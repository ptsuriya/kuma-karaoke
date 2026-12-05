//! Minimal NCN playback: song listing, SoundFont audio output, lyric timing.

mod audio;
mod catalog;
mod tempo;

use std::{fs, path::PathBuf, sync::{Arc, atomic::{AtomicBool, AtomicU64, Ordering}, mpsc}};

use kuma_midi::load_ncn;

pub use audio::Player;
pub use catalog::SongEntry;
pub use tempo::NowPlaying;

use audio::{Command, Current};
use catalog::{companion_path, list_songs_inner, resolve_companion, safe_name, song_path};
use tempo::now_playing;

#[tauri::command(async)]
pub fn list_songs(root: String) -> Result<Vec<SongEntry>, String> {
    list_songs_inner(root)
}

/// Optional start-up paths, so the host does not have to type them.
#[tauri::command]
pub fn defaults() -> (Option<String>, Option<String>) {
    (
        std::env::var("KUMA_NCN_ROOT").ok(),
        std::env::var("KUMA_SOUNDFONT").ok(),
    )
}

#[tauri::command(async)]
pub fn prepare_soundfont(
    player: tauri::State<'_, Player>,
    soundfont: String,
) -> Result<(), String> {
    player.sound_font(&soundfont).map(|_| ())
}

#[tauri::command(async)]
pub fn play_song(
    player: tauri::State<'_, Player>,
    root: String,
    folder: String,
    id: String,
    lyr: Option<String>,
    cur: Option<String>,
    soundfont: String,
    pitch: i32,
) -> Result<NowPlaying, String> {
    let root = PathBuf::from(root);
    let (folder, id) = (safe_name(&folder)?, safe_name(&id)?);
    // Prefer the on-disk companion names recorded by `list_songs`; fall back to
    // a case-insensitive lookup for callers that predate those fields.
    let lyr = match lyr {
        Some(name) => safe_name(&name)?.to_owned(),
        None => resolve_companion(&root, "LYRICS", "lyr", folder, id)
            .unwrap_or_else(|| format!("{id}.lyr")),
    };
    let cur = match cur {
        Some(name) => safe_name(&name)?.to_owned(),
        None => resolve_companion(&root, "CURSOR", "cur", folder, id)
            .unwrap_or_else(|| format!("{id}.cur")),
    };
    let mid = song_path(&root, "SONG", folder, id, "mid");
    let mut ncn = load_ncn(
        &fs::read(&mid).map_err(|e| format!("cannot read .mid: {e}"))?,
        &fs::read(companion_path(&root, "LYRICS", folder, &lyr)?)
            .map_err(|e| format!("cannot read .lyr: {e}"))?,
        &fs::read(companion_path(&root, "CURSOR", folder, &cur)?)
            .map_err(|e| format!("cannot read .cur: {e}"))?,
    )
    .map_err(|e| e.to_string())?;
    let pitch = pitch.clamp(-12, 12);
    if pitch != 0 {
        kuma_midi::transpose(&mut ncn.song, pitch);
    }
    let info = now_playing(&ncn, pitch, true)?;
    let soundfont = player.sound_font(&soundfont)?;

    let frames = Arc::new(AtomicU64::new(0));
    let failed = Arc::new(AtomicBool::new(false));
    let (reply, result) = mpsc::channel();
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::Play {
            soundfont,
            song: Box::new(ncn.song),
            frames: frames.clone(),
            failed: failed.clone(),
            reply,
        })
        .map_err(|e| e.to_string())?;
    let (sample_rate, pitch_applied) = result.recv().map_err(|e| e.to_string())??;
    *player.current.lock().map_err(|e| e.to_string())? = Some(Current {
        frames,
        failed,
        sample_rate,
    });
    let mut info = info;
    info.pitch_applied = pitch_applied;
    Ok(info)
}

#[tauri::command]
pub fn stop_song(player: tauri::State<'_, Player>) -> Result<(), String> {
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::Stop)
        .map_err(|e| e.to_string())?;
    *player.current.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

/// Seconds of audio rendered for the current song, null when stopped, or a
/// negative value after the output device failed.
#[tauri::command]
pub fn position(player: tauri::State<'_, Player>) -> Option<f64> {
    let current = player.current.lock().ok()?;
    let current = current.as_ref()?;
    if current.failed.load(Ordering::Relaxed) {
        return Some(-1.0);
    }
    Some(current.frames.load(Ordering::Relaxed) as f64 / f64::from(current.sample_rate))
}
