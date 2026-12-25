//! Minimal NCN/EMK playback: song listing, SoundFont audio output, lyric timing.

mod audio;
mod catalog;
mod loudness;
mod lyrics;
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
pub fn list_songs(player: tauri::State<'_, Player>, root: String) -> Result<Vec<SongEntry>, String> {
    let songs = list_songs_inner(root.clone())?;
    // Lyric search follows the library just listed; built in the background.
    lyrics::refresh(&player.lyrics, Path::new(&root), songs.clone());
    Ok(songs)
}

/// Songs whose lyrics contain `query` (tone marks, spaces and case ignored),
/// in library order. `ready` is false while the index is still being built.
#[tauri::command(async)]
pub fn search_lyrics(
    player: tauri::State<'_, Player>,
    query: String,
    limit: usize,
) -> lyrics::LyricsSearch {
    lyrics::search(&player.lyrics, &query, limit)
}

/// Optional start-up paths, so the host does not have to type them: the
/// environment first, then an `NCN` folder and a SoundFont shipped beside the
/// program. `root` and `soundfont` are the host's saved choices; one that still
/// exists is never replaced by a shipped one.
#[tauri::command(async)]
pub fn defaults(root: Option<String>, soundfont: Option<String>) -> (Option<String>, Option<String>) {
    let (found_root, found_font) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(shipped_library))
        .unwrap_or_default();
    let missing = |saved: Option<String>| !saved.is_some_and(|path| Path::new(path.trim()).exists());
    (
        std::env::var("KUMA_NCN_ROOT").ok().or(found_root.filter(|_| missing(root))),
        std::env::var("KUMA_SOUNDFONT").ok().or(found_font.filter(|_| missing(soundfont))),
    )
}

/// The song folder and SoundFont shipped in `dir`: `NCN` (with `SONG` in it),
/// and the first `.sf2` by name in `dir` or its `soundfont` folder.
fn shipped_library(dir: &Path) -> (Option<String>, Option<String>) {
    let root = dir.join("NCN");
    let root = root.join("SONG").is_dir().then(|| root.to_string_lossy().into_owned());
    let font = [dir.to_owned(), dir.join("soundfont")]
        .iter()
        .find_map(|dir| soundfonts_in(dir).ok()?.into_iter().next());
    (root, font)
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

/// Sets the MIDI reverb and chorus (percent of what each song sends) and the
/// drum kit (`None` for the song's own), for the songs playing and every
/// song after them.
#[tauri::command]
pub fn set_synth_fx(
    player: tauri::State<'_, Player>,
    reverb: u8,
    chorus: u8,
    drum_kit: Option<u8>,
) -> Result<(), String> {
    let fx = audio::SynthFx {
        reverb: reverb.min(kuma_synth::MAX_FX_PERCENT),
        chorus: chorus.min(kuma_synth::MAX_FX_PERCENT),
        drum_kit: drum_kit.filter(|kit| *kit < 128),
    };
    *player.fx.lock().map_err(|e| e.to_string())? = fx;
    for (_, controls, _) in player.live.lock().map_err(|e| e.to_string())?.iter() {
        controls.set_fx(fx.reverb, fx.chorus, fx.drum_kit);
    }
    Ok(())
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct DrumKit {
    pub program: u8,
    pub name: String,
}

/// The drum kits the SoundFont offers (its bank 128 presets).
#[tauri::command(async)]
pub fn list_drum_kits(
    player: tauri::State<'_, Player>,
    soundfont: String,
) -> Result<Vec<DrumKit>, String> {
    let font = player.sound_font(&soundfont)?;
    // rustysynth reads preset names as ASCII; Thai SoundFonts name kits in
    // Windows-874, so read the raw names from the file when we can.
    let thai = raw_drum_kit_names(Path::new(&soundfont)).unwrap_or_default();
    Ok(kuma_synth::drum_kits(&font)
        .into_iter()
        .map(|(program, name)| DrumKit {
            program,
            name: thai.get(&program).cloned().unwrap_or(name),
        })
        .collect())
}

/// Bank 128 preset names from an SF2 file's `phdr` chunk, decoded as
/// Windows-874. Seeks past the sample data, so only the headers are read.
fn raw_drum_kit_names(path: &Path) -> std::io::Result<std::collections::HashMap<u8, String>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path)?;
    let mut header = [0_u8; 12];
    file.read_exact(&mut header)?;
    if &header[0..4] != b"RIFF" || &header[8..12] != b"sfbk" {
        return Ok(Default::default());
    }
    let mut names = std::collections::HashMap::new();
    let mut chunk = [0_u8; 8];
    // Top-level LIST chunks: INFO, sdta, pdta.
    while file.read_exact(&mut chunk).is_ok() {
        let size = u64::from(u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]));
        let mut kind = [0_u8; 4];
        if &chunk[0..4] != b"LIST" || file.read_exact(&mut kind).is_err() {
            file.seek(SeekFrom::Current(((size + 1) & !1) as i64))?;
            continue;
        }
        if &kind != b"pdta" {
            file.seek(SeekFrom::Current(((size - 4 + 1) & !1) as i64))?;
            continue;
        }
        let end = file.stream_position()? + size - 4;
        while file.stream_position()? + 8 <= end {
            file.read_exact(&mut chunk)?;
            let sub = u64::from(u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]));
            if &chunk[0..4] != b"phdr" {
                file.seek(SeekFrom::Current(((sub + 1) & !1) as i64))?;
                continue;
            }
            let mut records = vec![0_u8; usize::try_from(sub).unwrap_or(0).min(1 << 20)];
            file.read_exact(&mut records)?;
            for record in records.chunks_exact(38) {
                let program = u16::from_le_bytes([record[20], record[21]]);
                let bank = u16::from_le_bytes([record[22], record[23]]);
                let Ok(program) = u8::try_from(program) else { continue };
                if bank != 128 || program >= 128 {
                    continue;
                }
                let raw = &record[..20];
                let raw = &raw[..raw.iter().position(|b| *b == 0).unwrap_or(raw.len())];
                let name = encoding_rs::WINDOWS_874.decode_without_bom_handling(raw).0.trim().to_owned();
                if !name.is_empty() {
                    names.entry(program).or_insert(name);
                }
            }
            return Ok(names);
        }
        break;
    }
    Ok(names)
}

/// The `.sf2` files next to `soundfont`, so the settings can offer them.
#[tauri::command]
pub fn list_soundfonts(soundfont: String) -> Result<Vec<String>, String> {
    let path = PathBuf::from(soundfont);
    let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty()) else {
        return Ok(Vec::new());
    };
    soundfonts_in(dir)
}

/// The `.sf2` files in `dir`, by name.
fn soundfonts_in(dir: &Path) -> Result<Vec<String>, String> {
    let mut fonts: Vec<String> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|entry| entry.path())
        .filter(|file| {
            file.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("sf2"))
                && !file
                    .file_name()
                    .is_some_and(|name| name.to_string_lossy().starts_with("._"))
        })
        .map(|file| file.to_string_lossy().into_owned())
        .collect();
    fonts.sort();
    Ok(fonts)
}

#[cfg(test)]
mod shipped_library_tests {
    use super::shipped_library;

    #[test]
    fn finds_songs_and_soundfont_beside_the_program() {
        let dir = std::env::temp_dir().join(format!("kuma-shipped-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("NCN")).unwrap();
        // An NCN folder without songs is not a library.
        assert_eq!(shipped_library(&dir), (None, None));

        std::fs::create_dir_all(dir.join("NCN/SONG")).unwrap();
        std::fs::create_dir_all(dir.join("soundfont")).unwrap();
        std::fs::write(dir.join("soundfont/b.sf2"), b"").unwrap();
        let path = |name: &str| Some(dir.join(name).to_string_lossy().into_owned());
        let (root, font) = shipped_library(&dir);
        assert_eq!(root, path("NCN"));
        assert_eq!(font.as_deref().map(std::path::Path::new), Some(dir.join("soundfont").join("b.sf2").as_path()));

        // One right beside the program comes first.
        std::fs::write(dir.join("LIVE.SF2"), b"").unwrap();
        assert_eq!(shipped_library(&dir).1, path("LIVE.SF2"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod drum_kit_name_tests {
    use super::raw_drum_kit_names;

    fn record(name: &[u8], program: u16, bank: u16) -> Vec<u8> {
        let mut record = vec![0_u8; 38];
        record[..name.len()].copy_from_slice(name);
        record[20..22].copy_from_slice(&program.to_le_bytes());
        record[22..24].copy_from_slice(&bank.to_le_bytes());
        record
    }

    fn list(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut chunk = b"LIST".to_vec();
        chunk.extend_from_slice(&u32::try_from(body.len() + 4).unwrap().to_le_bytes());
        chunk.extend_from_slice(kind);
        chunk.extend_from_slice(body);
        chunk
    }

    #[test]
    fn thai_kit_names_are_decoded_and_melodic_presets_skipped() {
        // "กลอง" in Windows-874.
        let thai = [0xA1, 0xC5, 0xCD, 0xA7];
        let mut phdr = b"phdr".to_vec();
        let records = [record(b"Piano", 0, 0), record(&thai, 40, 128), record(b"Jazz", 32, 128)].concat();
        phdr.extend_from_slice(&u32::try_from(records.len()).unwrap().to_le_bytes());
        phdr.extend_from_slice(&records);
        let body = [list(b"INFO", &[]), list(b"sdta", &[0; 6]), list(b"pdta", &phdr)].concat();
        let mut file = b"RIFF".to_vec();
        file.extend_from_slice(&u32::try_from(body.len() + 4).unwrap().to_le_bytes());
        file.extend_from_slice(b"sfbk");
        file.extend_from_slice(&body);
        let path = std::env::temp_dir().join(format!("kuma-kits-{}.sf2", std::process::id()));
        std::fs::write(&path, file).unwrap();
        let names = raw_drum_kit_names(&path).unwrap();
        std::fs::remove_file(&path).ok();
        assert_eq!(names.get(&40).map(String::as_str), Some("กลอง"));
        assert_eq!(names.get(&32).map(String::as_str), Some("Jazz"));
        assert!(!names.contains_key(&0));
    }
}
