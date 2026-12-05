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
use catalog::{list_songs_inner, safe_name, song_path};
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
    soundfont: String,
) -> Result<NowPlaying, String> {
    let root = PathBuf::from(root);
    let (folder, id) = (safe_name(&folder)?, safe_name(&id)?);
    let read = |kind: &str, ext: &str| {
        fs::read(song_path(&root, kind, folder, id, ext))
            .map_err(|e| format!("cannot read .{ext}: {e}"))
    };
    let ncn = load_ncn(
        &read("SONG", "mid")?,
        &read("LYRICS", "lyr")?,
        &read("CURSOR", "cur")?,
    )
    .map_err(|e| e.to_string())?;
    let info = now_playing(&ncn)?;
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
    let sample_rate = result.recv().map_err(|e| e.to_string())??;
    *player.current.lock().map_err(|e| e.to_string())? = Some(Current {
        frames,
        failed,
        sample_rate,
    });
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
