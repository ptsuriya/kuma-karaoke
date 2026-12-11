//! Minimal NCN/EMK playback: song listing, SoundFont audio output, lyric timing.

mod audio;
mod catalog;
mod loudness;
mod tempo;
mod transition;

use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
};

use kuma_midi::{ChannelInfo, NcnSong};
use kuma_synth::SoundFont;
use serde::{Serialize, Serializer};
use tauri::AppHandle;

pub use audio::Player;
pub use catalog::SongEntry;

use audio::{Command, Current};
use catalog::{list_songs_inner, load_song, song_source_file};
use loudness::{GainCell, SongKey};
use tempo::now_playing;
use transition::{PlaybackNowPlaying as BasePlaybackNowPlaying, TransitionSettings, song_timing};

/// A song's loudness trim, and whether it still has to be measured.
struct LoudnessPlan {
    cell: GainCell,
    root: PathBuf,
    key: Option<SongKey>,
    measure: bool,
}

/// Starting trim for a song: its cached measurement, or the median of the
/// songs measured before it. The cache key is the file the song plays from
/// (its EMK container or its `.mid`), so editing it measures it again.
fn plan_loudness(player: &Player, root: &Path, folder: &str, id: &str) -> Result<LoudnessPlan, String> {
    let key = song_source_file(root, folder, id)
        .and_then(|(path, name)| SongKey::new(&path, folder, &name));
    let cell = loudness::gain_cell(1.0);
    let start = player
        .loudness
        .lock()
        .map_err(|e| e.to_string())?
        .start(root, key.as_ref(), &cell);
    cell.store(start.gain.to_bits(), Ordering::Relaxed);
    Ok(LoudnessPlan {
        cell,
        root: root.to_owned(),
        key,
        measure: start.measure,
    })
}

/// Measures a song on its own worker thread (never the audio callback), then
/// caches the result and moves any deck still holding the song to it.
fn measure_in_background(
    player: &Player,
    plan: LoudnessPlan,
    sound_font: Arc<SoundFont>,
    ncn: NcnSong,
) -> Result<(), String> {
    if !plan.measure {
        return Ok(());
    }
    let cache = player.loudness.clone();
    let commands = player.commands.lock().map_err(|e| e.to_string())?.clone();
    let sample_rate = player.sample_rate;
    thread::Builder::new()
        .name("kuma-loudness".to_owned())
        .spawn(move || {
            let lufs = loudness::measure_song(&sound_font, &ncn, sample_rate);
            let changed = cache
                .lock()
                .map(|mut cache| cache.finish(&plan.root, plan.key.as_ref(), &plan.cell, lufs))
                .unwrap_or(false);
            if changed {
                let _ = commands.send(Command::RefreshLoudness);
            }
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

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
/// `pitch`, `speed`, `muted_channels` and `mute_guide` set the starting state,
/// so the first note is already right. [`set_live`] changes them during
/// playback. `speed` is a fraction of the file's tempo, clamped to `0.7..=1.3`.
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
    speed: Option<f64>,
    muted_channels: Vec<u8>,
    mute_guide: bool,
) -> Result<PlaybackNowPlaying, String> {
    player.register_app(&app);
    let root = PathBuf::from(root);
    let ncn = load_song(&root, &folder, &id, lyr.as_deref(), cur.as_deref())?;
    let channels = kuma_midi::channel_summary(&ncn.song);
    let pitch = pitch.clamp(-12, 12);
    let muted_channels = starting_mutes(muted_channels, mute_guide, &channels);
    let soundfont = player.sound_font(&soundfont)?;
    let settings = *player.transition.lock().map_err(|e| e.to_string())?;
    let (start_offset, end) = song_timing(&ncn, settings)?;
    let mut synth = player.prepare_source(&soundfont, &ncn.song)?;
    let pitch_applied = synth.is_live();
    let controls = synth.controls();
    controls.set(pitch, &muted_channels);
    // Trimmed at the file's own tempo, so the offset is in song seconds.
    let start_offset = if settings.mode == transition::TransitionMode::SmartNonstop {
        audio::trim_source(&mut synth, start_offset, player.sample_rate)
    } else {
        0.0
    };
    controls.set_speed(speed.unwrap_or(1.0));
    let speed = controls.speed();
    let generation = player.next_generation.fetch_add(1, Ordering::Relaxed);
    let info = now_playing(&ncn, pitch, pitch_applied, speed)?;
    player.remember_controls(generation, controls.clone(), ncn.key.clone());
    let response = PlaybackNowPlaying {
        playback: BasePlaybackNowPlaying {
            now_playing: info,
            generation,
            start_offset,
            transition_point: end.transition_point(settings.crossfade_s, speed),
            song_end: end,
        },
        channels,
    };
    let event_payload = Arc::new(serde_json::to_value(&response).map_err(|e| e.to_string())?);

    let loudness = plan_loudness(&player, &root, &folder, &id)?;
    let snapshot = Arc::new(audio::Snapshot {
        generation,
        frames: Arc::new(AtomicU64::new(0)),
        finished: Arc::new(AtomicBool::new(false)),
        failed: player.device_failed.clone(),
        clock: controls,
        start_offset,
        end,
        now_playing: event_payload,
        loudness_gain: loudness.cell.clone(),
    });
    let current = Current::new(&snapshot);
    // Not yet measured: the song starts at the median level and glides to
    // its own once the worker finishes.
    let _ = measure_in_background(&player, loudness, soundfont, ncn);
    let (reply, result) = mpsc::channel();
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::Play { source: Box::new(synth), snapshot, reply })
        .map_err(|e| e.to_string())?;
    result.recv().map_err(|e| e.to_string())??;
    *player.current.lock().map_err(|e| e.to_string())? = Some(current);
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
    speed: Option<f64>,
    muted_channels: Vec<u8>,
    mute_guide: bool,
) -> Result<(), String> {
    player.register_app(&app);
    let root = PathBuf::from(root);
    let ncn = load_song(&root, &folder, &id, None, None)?;
    let channels = kuma_midi::channel_summary(&ncn.song);
    let pitch = pitch.clamp(-12, 12);
    let muted_channels = starting_mutes(muted_channels, mute_guide, &channels);
    let soundfont = player.sound_font(&soundfont)?;
    let settings = *player.transition.lock().map_err(|e| e.to_string())?;
    let (start_offset, end) = song_timing(&ncn, settings)?;
    let mut synth = player.prepare_source(&soundfont, &ncn.song)?;
    let pitch_applied = synth.is_live();
    let controls = synth.controls();
    controls.set(pitch, &muted_channels);
    let start_offset = if settings.mode == transition::TransitionMode::SmartNonstop {
        audio::trim_source(&mut synth, start_offset, player.sample_rate)
    } else {
        0.0
    };
    controls.set_speed(speed.unwrap_or(1.0));
    let speed = controls.speed();
    let generation = player.next_generation.fetch_add(1, Ordering::Relaxed);
    let info = now_playing(&ncn, pitch, pitch_applied, speed)?;
    player.remember_controls(generation, controls.clone(), ncn.key.clone());
    let response = PlaybackNowPlaying {
        playback: BasePlaybackNowPlaying {
            now_playing: info,
            generation,
            start_offset,
            transition_point: end.transition_point(settings.crossfade_s, speed),
            song_end: end,
        },
        channels,
    };
    let event_payload = Arc::new(serde_json::to_value(&response).map_err(|e| e.to_string())?);
    let loudness = plan_loudness(&player, &root, &folder, &id)?;
    let snapshot = Arc::new(audio::Snapshot {
        generation,
        frames: Arc::new(AtomicU64::new(0)),
        finished: Arc::new(AtomicBool::new(false)),
        failed: player.device_failed.clone(),
        clock: controls,
        start_offset,
        end,
        now_playing: event_payload,
        loudness_gain: loudness.cell.clone(),
    });
    // The next song is usually measured long before it starts, so its trim
    // is set before its first frame.
    let _ = measure_in_background(&player, loudness, soundfont, ncn);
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

/// Changes key, muted channels and, when given, speed (`0.7..=1.3` of the
/// file's tempo) of a loaded song without restarting it. Lyric timing and an
/// automatic transition follow the new speed. Returns the key name to show.
#[tauri::command]
pub fn set_live(
    player: tauri::State<'_, Player>,
    generation: u64,
    pitch: i32,
    muted_channels: Vec<u8>,
    speed: Option<f64>,
) -> Result<String, String> {
    let live = player.live.lock().map_err(|e| e.to_string())?;
    let (_, controls, key) = live
        .iter()
        .find(|(loaded, _, _)| *loaded == generation)
        .ok_or("song is no longer loaded")?;
    let pitch = pitch.clamp(-12, 12);
    controls.set(pitch, &muted_channels);
    if let Some(speed) = speed {
        controls.set_speed(speed);
    }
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
pub fn set_eq(
    player: tauri::State<'_, Player>,
    bands: [f32; kuma_audio::EQ_BANDS],
) -> Result<(), String> {
    let bands = bands.map(|gain| {
        if gain.is_finite() {
            gain.clamp(-kuma_audio::EQ_MAX_GAIN_DB, kuma_audio::EQ_MAX_GAIN_DB)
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

/// Turns loudness matching for MIDI songs on or off (on by default). On, each
/// song plays at its measured trim towards -16 LUFS; off, at unity.
#[tauri::command]
pub fn set_loudness(player: tauri::State<'_, Player>, enabled: bool) -> Result<(), String> {
    player
        .commands
        .lock()
        .map_err(|e| e.to_string())?
        .send(Command::SetLoudness(enabled))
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

/// Position of the current deck in song seconds since its trimmed start (add
/// the song's `start_offset` for lyric time), null when stopped, or a
/// negative seconds value after the output device failed. Song seconds follow
/// the file's tempo map, so they match the lyrics at any speed.
#[tauri::command]
pub fn position(player: tauri::State<'_, Player>) -> Option<Position> {
    let current = player.current.lock().ok()?;
    let current = current.as_ref()?;
    let seconds = if current.failed.load(Ordering::Relaxed) {
        -1.0
    } else {
        current.song_seconds()
    };

    Some(Position {
        generation: current.generation,
        seconds,
        finished: current.finished.load(Ordering::Relaxed),
    })
}
