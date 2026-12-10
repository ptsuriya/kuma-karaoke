//! Minimal NCN playback: song listing, SoundFont audio output, lyric timing.

mod audio;
mod catalog;
mod tempo;
mod transition;

use std::{fs, path::PathBuf, sync::{Arc, atomic::{AtomicBool, AtomicU64, Ordering}, mpsc}};

use kuma_midi::{ChannelInfo, load_ncn};
use serde::{Serialize, Serializer};
use tauri::AppHandle;

pub use audio::Player;
pub use catalog::SongEntry;

use audio::{Command, Current};
use catalog::{companion_path, list_songs_inner, resolve_companion, safe_name};
use tempo::now_playing;
use transition::{PlaybackNowPlaying as BasePlaybackNowPlaying, TransitionSettings, song_timing};

#[derive(Serialize)]
pub(crate) struct PlaybackNowPlaying {
    #[serde(flatten)]
    pub(crate) playback: BasePlaybackNowPlaying,
    #[serde(serialize_with = "serialize_channel_infos")]
    pub(crate) channels: Vec<ChannelInfo>,
}

#[derive(Serialize)]
struct SerializedChannelInfo {
    channel: u8,
    note_count: u32,
    program: Option<u8>,
    is_likely_melody: bool,
}

fn serialize_channel_infos<S>(
    channels: &Vec<ChannelInfo>,
    serializer: S,
) -> Result<S::Ok, S::Error>
where
    S: Serializer,
{
    channels
        .iter()
        .map(|info| SerializedChannelInfo {
            channel: info.channel,
            note_count: info.note_count,
            program: info.program,
            is_likely_melody: info.is_likely_melody,
        })
        .collect::<Vec<_>>()
        .serialize(serializer)
}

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

/// Loads and starts a song.
///
/// `pitch`, `muted_channels` and `mute_guide` set the starting state, so the
/// first note is already right. [`set_live`] changes them during playback.
#[tauri::command(async)]
pub fn play_song(
    player: tauri::State<'_, Player>,
    app: AppHandle,
    root: String,
    folder: String,
    id: String,
    lyr: Option<String>,
    cur: Option<String>,
    soundfont: String,
    pitch: i32,
    muted_channels: Vec<u8>,
    mute_guide: bool,
) -> Result<PlaybackNowPlaying, String> {
    player.register_app(&app);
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
    let mid = resolve_companion(&root, "SONG", "mid", folder, id)
        .unwrap_or_else(|| format!("{id}.mid"));
    let ncn = load_ncn(
        &fs::read(companion_path(&root, "SONG", folder, &mid)?)
            .map_err(|e| format!("cannot read .mid: {e}"))?,
        &fs::read(companion_path(&root, "LYRICS", folder, &lyr)?)
            .map_err(|e| format!("cannot read .lyr: {e}"))?,
        &fs::read(companion_path(&root, "CURSOR", folder, &cur)?)
            .map_err(|e| format!("cannot read .cur: {e}"))?,
    )
    .map_err(|e| e.to_string())?;
    let channels = kuma_midi::channel_summary(&ncn.song);
    let pitch = pitch.clamp(-12, 12);
    let muted_channels = starting_mutes(muted_channels, mute_guide, &channels);
    let soundfont = player.sound_font(&soundfont)?;
    let settings = *player.transition.lock().map_err(|e| e.to_string())?;
    let (start_offset, transition_point) = song_timing(&ncn, settings)?;
    let mut synth = player.prepare_source(&soundfont, &ncn.song)?;
    let pitch_applied = synth.is_live();
    let controls = synth.controls();
    controls.set(pitch, &muted_channels);
    let start_offset = if settings.mode == transition::TransitionMode::SmartNonstop {
        audio::trim_source(&mut synth, start_offset, player.sample_rate)
    } else {
        0.0
    };
    let generation = player.next_generation.fetch_add(1, Ordering::Relaxed);
    let info = now_playing(&ncn, pitch, pitch_applied)?;
    player.remember_controls(generation, controls, ncn.key.clone());
    let response = PlaybackNowPlaying {
        playback: BasePlaybackNowPlaying {
            now_playing: info,
            generation,
            start_offset,
            transition_point,
        },
        channels,
    };
    let event_payload = Arc::new(serde_json::to_value(&response).map_err(|e| e.to_string())?);

    let frames = Arc::new(AtomicU64::new(0));
    let finished = Arc::new(AtomicBool::new(false));
    let failed = player.device_failed.clone();
    let snapshot = Arc::new(audio::Snapshot {
        generation,
        frames: frames.clone(),
        finished: finished.clone(),
        failed: failed.clone(),
        // The deck counts frames from the trimmed start, not from the file's.
        transition_point: transition_point - start_offset,
        now_playing: event_payload,
    });
    let (reply, result) = mpsc::channel();
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::Play { source: Box::new(synth), snapshot, reply })
        .map_err(|e| e.to_string())?;
    result.recv().map_err(|e| e.to_string())??;
    *player.current.lock().map_err(|e| e.to_string())? = Some(Current {
        generation,
        frames,
        finished,
        failed,
        sample_rate: player.sample_rate,
    });
    Ok(response)
}

#[tauri::command(async)]
pub fn prepare_next(
    player: tauri::State<'_, Player>,
    app: AppHandle,
    root: String,
    folder: String,
    id: String,
    soundfont: String,
    pitch: i32,
    muted_channels: Vec<u8>,
    mute_guide: bool,
) -> Result<(), String> {
    player.register_app(&app);
    let root = PathBuf::from(root);
    let (folder, id) = (safe_name(&folder)?, safe_name(&id)?);
    let lyr = resolve_companion(&root, "LYRICS", "lyr", folder, id)
        .unwrap_or_else(|| format!("{id}.lyr"));
    let cur = resolve_companion(&root, "CURSOR", "cur", folder, id)
        .unwrap_or_else(|| format!("{id}.cur"));
    let mid = resolve_companion(&root, "SONG", "mid", folder, id)
        .unwrap_or_else(|| format!("{id}.mid"));
    let ncn = load_ncn(
        &fs::read(companion_path(&root, "SONG", folder, &mid)?)
            .map_err(|e| format!("cannot read .mid: {e}"))?,
        &fs::read(companion_path(&root, "LYRICS", folder, &lyr)?)
            .map_err(|e| format!("cannot read .lyr: {e}"))?,
        &fs::read(companion_path(&root, "CURSOR", folder, &cur)?)
            .map_err(|e| format!("cannot read .cur: {e}"))?,
    )
    .map_err(|e| e.to_string())?;
    let channels = kuma_midi::channel_summary(&ncn.song);
    let pitch = pitch.clamp(-12, 12);
    let muted_channels = starting_mutes(muted_channels, mute_guide, &channels);
    let soundfont = player.sound_font(&soundfont)?;
    let settings = *player.transition.lock().map_err(|e| e.to_string())?;
    let (start_offset, transition_point) = song_timing(&ncn, settings)?;
    let mut synth = player.prepare_source(&soundfont, &ncn.song)?;
    let pitch_applied = synth.is_live();
    let controls = synth.controls();
    controls.set(pitch, &muted_channels);
    let start_offset = if settings.mode == transition::TransitionMode::SmartNonstop {
        audio::trim_source(&mut synth, start_offset, player.sample_rate)
    } else {
        0.0
    };
    let generation = player.next_generation.fetch_add(1, Ordering::Relaxed);
    let info = now_playing(&ncn, pitch, pitch_applied)?;
    player.remember_controls(generation, controls, ncn.key.clone());
    let response = PlaybackNowPlaying {
        playback: BasePlaybackNowPlaying {
            now_playing: info,
            generation,
            start_offset,
            transition_point,
        },
        channels,
    };
    let event_payload = Arc::new(serde_json::to_value(&response).map_err(|e| e.to_string())?);
    let snapshot = Arc::new(audio::Snapshot {
        generation,
        frames: Arc::new(AtomicU64::new(0)),
        finished: Arc::new(AtomicBool::new(false)),
        failed: player.device_failed.clone(),
        transition_point: transition_point - start_offset,
        now_playing: event_payload,
    });
    let (reply, result) = mpsc::channel();
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::PrepareNext { source: Box::new(synth), snapshot, reply })
        .map_err(|e| e.to_string())?;
    result.recv().map_err(|e| e.to_string())??;
    Ok(())
}

fn starting_mutes(mut muted: Vec<u8>, mute_guide: bool, channels: &[ChannelInfo]) -> Vec<u8> {
    if mute_guide {
        muted.extend(
            channels
                .iter()
                .filter(|info| info.is_likely_melody)
                .map(|info| info.channel),
        );
    }
    muted
}

/// Changes key and muted channels of a loaded song without restarting it.
/// Returns the key name to show.
#[tauri::command]
pub fn set_live(
    player: tauri::State<'_, Player>,
    generation: u64,
    pitch: i32,
    muted_channels: Vec<u8>,
) -> Result<String, String> {
    let live = player.live.lock().map_err(|e| e.to_string())?;
    let (_, controls, key) = live
        .iter()
        .find(|(loaded, _, _)| *loaded == generation)
        .ok_or("song is no longer loaded")?;
    let pitch = pitch.clamp(-12, 12);
    controls.set(pitch, &muted_channels);
    Ok(kuma_midi::transposed_key_name(key, pitch))
}

/// Drops the prepared next song, so it cannot start by itself.
#[tauri::command]
pub fn cancel_next(player: tauri::State<'_, Player>) -> Result<(), String> {
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::CancelNext)
        .map_err(|e| e.to_string())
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

#[tauri::command]
pub fn fade_out(player: tauri::State<'_, Player>, seconds: f64) -> Result<(), String> {
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::FadeOut { seconds })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_transition(
    player: tauri::State<'_, Player>,
    mode: String,
    crossfade_s: f64,
) -> Result<(), String> {
    let settings = TransitionSettings::new(&mode, crossfade_s)?;
    *player.transition.lock().map_err(|e| e.to_string())? = settings;
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::SetTransition(settings))
        .map_err(|e| e.to_string())
}

/// Sets the live post-mix 5-band EQ, in dB per band (clamped to `-8..=8`).
///
/// Bands, low to high: 90 Hz low-shelf, 250 Hz peak (Q 1), 1000 Hz peak
/// (Q 0.9), 3000 Hz peak (Q 1), 8000 Hz high-shelf. Changes apply immediately
/// to the currently playing deck.
#[tauri::command]
pub fn set_eq(player: tauri::State<'_, Player>, bands: [f32; 5]) -> Result<(), String> {
    let bands = bands.map(|gain| {
        if gain.is_finite() {
            gain.clamp(-8.0, 8.0)
        } else {
            0.0
        }
    });
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::SetEq(bands))
        .map_err(|e| e.to_string())
}

/// Pauses or resumes the song that is playing, with a short fade. While
/// paused the position stays put, and any prepared transition waits.
/// Starting, stopping or fading out a song ends the pause.
#[tauri::command]
pub fn set_paused(player: tauri::State<'_, Player>, paused: bool) -> Result<(), String> {
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::SetPaused(paused))
        .map_err(|e| e.to_string())
}

/// Sets the master output level, `0.0..=1.0` (clamped), ramped to avoid clicks.
#[tauri::command]
pub fn set_volume(player: tauri::State<'_, Player>, volume: f32) -> Result<(), String> {
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::SetVolume(volume))
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct Position {
    pub generation: u64,
    pub seconds: f64,
    pub finished: bool,
}

/// Position of the current deck, null when stopped, or a negative seconds
/// value after the output device failed.
#[tauri::command]
pub fn position(player: tauri::State<'_, Player>) -> Option<Position> {
    let current = player.current.lock().ok()?;
    let current = current.as_ref()?;
    let seconds = if current.failed.load(Ordering::Relaxed) {
        -1.0
    } else {
        current.frames.load(Ordering::Relaxed) as f64 / f64::from(current.sample_rate.max(1))
    };
    Some(Position {
        generation: current.generation,
        seconds,
        finished: current.finished.load(Ordering::Relaxed),
    })
}
