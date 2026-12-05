//! Minimal NCN playback: song listing, SoundFont audio output, lyric timing.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::SystemTime,
};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use kuma_audio::Source;
use kuma_midi::{NcnSong, Song, load_ncn};
use kuma_synth::{SoundFont, SoundFontSynth, load_sound_font};
use midly::{MetaMessage, Timing, TrackEventKind};
use serde::{Deserialize, Serialize};

const BLOCK_FRAMES: usize = 512;

#[derive(Serialize, Deserialize, Clone)]
pub struct SongEntry {
    folder: String,
    id: String,
    title: String,
    artist: String,
}

#[derive(Serialize)]
pub struct Segment {
    text: String,
    start: f64,
}

#[derive(Serialize)]
pub struct Line {
    segments: Vec<Segment>,
    end: f64,
}

#[derive(Serialize)]
pub struct NowPlaying {
    title: String,
    artist: String,
    key: String,
    duration: f64,
    lines: Vec<Line>,
}

struct Playback {
    // Dropping the stream stops audio.
    _stream: cpal::Stream,
}

enum Command {
    Play {
        soundfont: Arc<SoundFont>,
        song: Box<Song>,
        frames: Arc<AtomicU64>,
        failed: Arc<AtomicBool>,
        reply: mpsc::Sender<Result<u32, String>>,
    },
    Stop,
}

struct Current {
    frames: Arc<AtomicU64>,
    failed: Arc<AtomicBool>,
    sample_rate: u32,
}

/// Owns the audio thread. `cpal::Stream` never leaves that thread.
pub struct Player {
    commands: Mutex<mpsc::Sender<Command>>,
    current: Mutex<Option<Current>>,
    // The last parsed SoundFont, keyed by path and modification time.
    soundfont: Mutex<Option<(String, SystemTime, Arc<SoundFont>)>>,
}

impl Player {
    fn sound_font(&self, path: &str) -> Result<Arc<SoundFont>, String> {
        let error = |e| format!("cannot read SoundFont: {e}");
        let modified = fs::metadata(path)
            .and_then(|m| m.modified())
            .map_err(error)?;
        let mut cache = self.soundfont.lock().map_err(|e| e.to_string())?;
        if let Some((cached, time, font)) = cache.as_ref()
            && cached == path
            && *time == modified
        {
            return Ok(font.clone());
        }
        *cache = None;
        let font = load_sound_font(&fs::read(path).map_err(error)?).map_err(|e| e.to_string())?;
        *cache = Some((path.to_owned(), modified, font.clone()));
        Ok(font)
    }
}

impl Default for Player {
    fn default() -> Self {
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            let mut playback: Option<Playback> = None;
            for command in receiver {
                drop(playback.take());
                if let Command::Play {
                    soundfont,
                    song,
                    frames,
                    failed,
                    reply,
                } = command
                {
                    let result = start(&soundfont, &song, frames, failed).map(|(started, rate)| {
                        playback = Some(started);
                        rate
                    });
                    let _ = reply.send(result);
                }
            }
        });
        Self {
            commands: Mutex::new(sender),
            current: Mutex::new(None),
            soundfont: Mutex::new(None),
        }
    }
}

fn start(
    soundfont: &Arc<SoundFont>,
    song: &Song,
    frames: Arc<AtomicU64>,
    failed: Arc<AtomicBool>,
) -> Result<(Playback, u32), String> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("no audio output device")?;
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let rate = config.sample_rate.0;
    let synth = SoundFontSynth::with_sound_font(soundfont, song, rate, BLOCK_FRAMES)
        .map_err(|e| e.to_string())?;

    let stream = match format {
        cpal::SampleFormat::F32 => build::<f32>(&device, &config, synth, frames, failed),
        cpal::SampleFormat::I16 => build::<i16>(&device, &config, synth, frames, failed),
        other => return Err(format!("unsupported output format {other}")),
    }?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((Playback { _stream: stream }, rate))
}

fn build<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut synth: SoundFontSynth,
    frames: Arc<AtomicU64>,
    failed: Arc<AtomicBool>,
) -> Result<cpal::Stream, String> {
    let channels = usize::from(config.channels);
    let mut stereo = [0.0_f32; BLOCK_FRAMES * 2];
    device
        .build_output_stream(
            config,
            // Audio callback: no allocation, locks, I/O or logging.
            move |out: &mut [T], _| {
                for block in out.chunks_mut(BLOCK_FRAMES * channels) {
                    let count = block.len() / channels;
                    synth.render(&mut stereo[..count * 2], count);
                    for (index, frame) in block.chunks_mut(channels).enumerate() {
                        let left = stereo[index * 2];
                        let right = stereo[index * 2 + 1];
                        for (channel, sample) in frame.iter_mut().enumerate() {
                            let value = match (channels, channel) {
                                (1, _) => (left + right) * 0.5,
                                (_, 0) => left,
                                (_, 1) => right,
                                _ => 0.0,
                            };
                            *sample = T::from_sample(value);
                        }
                    }
                    frames.fetch_add(count as u64, Ordering::Relaxed);
                }
            },
            // No I/O here either: the UI picks the flag up while polling.
            move |_| failed.store(true, Ordering::Relaxed),
            None,
        )
        .map_err(|e| e.to_string())
}

/// Maps SMF ticks to seconds using every tempo event in the file.
struct TempoMap {
    ticks_per_quarter: f64,
    // (tick, microseconds per quarter), sorted by tick.
    changes: Vec<(u32, u32)>,
}

impl TempoMap {
    fn new(song: &Song) -> Result<Self, String> {
        let Timing::Metrical(ticks) = song.smf.header.timing else {
            return Err("SMPTE MIDI timing is not supported".into());
        };
        let mut changes = Vec::new();
        for track in &song.smf.tracks {
            let mut tick = 0_u32;
            for event in track {
                tick = tick.saturating_add(event.delta.as_int());
                if let TrackEventKind::Meta(MetaMessage::Tempo(tempo)) = event.kind {
                    changes.push((tick, tempo.as_int()));
                }
            }
        }
        changes.sort_by_key(|change| change.0);
        Ok(Self {
            ticks_per_quarter: f64::from(ticks.as_int()),
            changes,
        })
    }

    fn seconds(&self, target: u32) -> f64 {
        let (mut at, mut tempo, mut micros) = (0_u32, 500_000_u32, 0.0_f64);
        for &(tick, next) in self.changes.iter().take_while(|c| c.0 < target) {
            micros += f64::from(tick - at) * f64::from(tempo) / self.ticks_per_quarter;
            (at, tempo) = (tick, next);
        }
        micros += f64::from(target - at) * f64::from(tempo) / self.ticks_per_quarter;
        micros / 1_000_000.0
    }
}

fn now_playing(ncn: &NcnSong) -> Result<NowPlaying, String> {
    let tempo = TempoMap::new(&ncn.song)?;
    let mut clusters = ncn.song.lyrics.iter();
    let lines = ncn
        .lines
        .iter()
        .map(|line| {
            let mut remaining = line.text.chars().count();
            let mut segments = Vec::new();
            while remaining > 0 {
                let Some(cluster) = clusters.next() else {
                    break;
                };
                remaining = remaining.saturating_sub(cluster.text.chars().count());
                segments.push(Segment {
                    text: cluster.text.clone(),
                    start: tempo.seconds(cluster.tick),
                });
            }
            Line {
                segments,
                end: tempo.seconds(line.end_tick),
            }
        })
        .collect();
    let end_tick = ncn
        .song
        .smf
        .tracks
        .iter()
        .map(|track| track.iter().map(|e| e.delta.as_int()).sum::<u32>())
        .max()
        .unwrap_or(0);
    Ok(NowPlaying {
        title: ncn.title.clone(),
        artist: ncn.artist.clone(),
        key: ncn.key.clone(),
        duration: tempo.seconds(end_tick),
        lines,
    })
}

fn safe_name(name: &str) -> Result<&str, String> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name.contains("..") {
        return Err("invalid song name".into());
    }
    Ok(name)
}

fn song_path(root: &Path, kind: &str, folder: &str, id: &str, ext: &str) -> PathBuf {
    root.join(kind).join(folder).join(format!("{id}.{ext}"))
}

/// One `SONG/<folder>` directory's entries, plus the mtime they were read at
/// (so `list_songs` can tell, on a later call, whether the folder changed).
#[derive(Serialize, Deserialize, Clone)]
struct CachedFolder {
    modified: SystemTime,
    songs: Vec<SongEntry>,
}

/// On-disk cache of `list_songs`'s scan, keyed by SONG subfolder name. Each
/// entry is only reused while its folder's mtime still matches, so an added,
/// removed or edited song file is picked up on the next call; folders that
/// no longer exist are dropped when the cache is rewritten.
type CatalogCache = std::collections::HashMap<String, CachedFolder>;

fn catalog_cache_path(root: &Path) -> PathBuf {
    root.join(".kuma_catalog.json")
}

fn read_catalog_cache(root: &Path) -> CatalogCache {
    fs::read(catalog_cache_path(root))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_catalog_cache(root: &Path, cache: &CatalogCache) {
    if let Ok(bytes) = serde_json::to_vec(cache) {
        let _ = fs::write(catalog_cache_path(root), bytes);
    }
}

/// Scans one `SONG/<folder>` directory and reads each song's `.lyr` header
/// for title/artist. This is the expensive part `list_songs` caches.
fn scan_folder(root: &Path, folder: &str, dir: &Path) -> Vec<SongEntry> {
    let Ok(files) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut songs = Vec::new();
    for file in files.flatten() {
        let path = file.path();
        let is_mid = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("mid"));
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !is_mid {
            continue;
        }
        let Ok(lyr) = fs::read(song_path(root, "LYRICS", folder, id, "lyr")) else {
            continue;
        };
        let mut header = lyr.split(|b| *b == b'\n').map(|line| {
            encoding_rs::WINDOWS_874
                .decode_without_bom_handling(line)
                .0
                .trim()
                .to_owned()
        });
        songs.push(SongEntry {
            folder: folder.to_owned(),
            id: id.to_owned(),
            title: header.next().unwrap_or_default(),
            artist: header.next().unwrap_or_default(),
        });
    }
    songs
}

#[tauri::command(async)]
pub fn list_songs(root: String) -> Result<Vec<SongEntry>, String> {
    let root = PathBuf::from(root);
    let folders = fs::read_dir(root.join("SONG"))
        .map_err(|e| format!("cannot read the SONG folder: {e}"))?;
    let mut cache = read_catalog_cache(&root);
    let mut fresh = CatalogCache::new();
    let mut songs = Vec::new();
    for folder in folders.flatten() {
        let Ok(metadata) = folder.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        let name = folder.file_name().to_string_lossy().into_owned();
        let entries = match cache.remove(&name) {
            Some(cached) if cached.modified == modified => cached.songs,
            _ => scan_folder(&root, &name, &folder.path()),
        };
        songs.extend(entries.iter().cloned());
        fresh.insert(name, CachedFolder { modified, songs: entries });
    }
    write_catalog_cache(&root, &fresh);
    songs.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(songs)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tempo_changes_are_applied_from_their_tick() {
        let map = TempoMap {
            ticks_per_quarter: 100.0,
            changes: vec![(100, 1_000_000)],
        };

        assert!((map.seconds(100) - 0.5).abs() < 1e-9);
        assert!((map.seconds(200) - 1.5).abs() < 1e-9);
    }

    /// Local check with real files: set KUMA_NCN_ROOT, then `cargo test -p
    /// kuma-desktop -- --ignored --nocapture real_songs_parse`. Parses every
    /// song in the library (no audio, so this stays fast even over the full
    /// ~71k-song corpus) and tallies failures by error message, since a
    /// multi-year, multi-tagger library has far more header variation than
    /// any small fixture can cover - this is a survey, not an assertion that
    /// every single file must parse.
    #[test]
    #[ignore]
    fn real_songs_parse() {
        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let started = std::time::Instant::now();
        let songs = list_songs(root.clone()).unwrap();
        println!("list_songs: {:?} for {} songs", started.elapsed(), songs.len());
        let root = PathBuf::from(root);
        let mut failures: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        let mut ok = 0;
        for entry in &songs {
            let read = |kind, ext| song_path(&root, kind, &entry.folder, &entry.id, ext);
            let result = (|| -> Result<_, String> {
                let mid = fs::read(read("SONG", "mid")).map_err(|e| e.to_string())?;
                let lyr = fs::read(read("LYRICS", "lyr")).map_err(|e| e.to_string())?;
                let cur = fs::read(read("CURSOR", "cur")).map_err(|e| e.to_string())?;
                load_ncn(&mid, &lyr, &cur).map_err(|e| e.to_string())
            })();
            match result {
                Ok(_) => ok += 1,
                Err(message) => *failures.entry(message).or_insert(0) += 1,
            }
        }
        println!("parsed {ok} / {} songs", songs.len());
        let mut failures: Vec<_> = failures.into_iter().collect();
        failures.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
        for (message, count) in failures.iter().take(20) {
            println!("{count:>6}  {message}");
        }
        // One-off diagnostic: bucket the "cursor file has A values, but
        // lyrics require B" failures by delta (B - A), to see whether most
        // are "missing exactly the final value" (delta 1, likely a real bug
        // still worth fixing) versus a genuinely different sub-format
        // (larger deltas).
        let mut by_delta: std::collections::HashMap<i64, usize> = std::collections::HashMap::new();
        let mut other = 0usize;
        for (message, count) in &failures {
            if let Some(rest) = message.strip_prefix("invalid NCN data: cursor file has ") {
                let mut parts = rest.split(" values, but lyrics require ");
                match (parts.next().and_then(|a| a.parse::<i64>().ok()), parts.next().and_then(|b| b.parse::<i64>().ok())) {
                    (Some(a), Some(b)) => *by_delta.entry(b - a).or_insert(0) += count,
                    _ => other += count,
                }
            } else {
                other += count;
            }
        }
        let mut by_delta: Vec<_> = by_delta.into_iter().collect();
        by_delta.sort_by_key(|(delta, _)| *delta);
        println!("--- cursor-shortfall failures by delta (required - available) ---");
        for (delta, count) in &by_delta {
            println!("delta {delta:>4}: {count:>6} songs");
        }
        println!("other failure kinds: {other}");
    }

    /// Local check with real files: set KUMA_NCN_ROOT and KUMA_SOUNDFONT,
    /// then `cargo test -p kuma-desktop -- --ignored --nocapture
    /// real_songs_render`. Renders a bounded sample (not the whole ~71k-song
    /// library - that would take far too long at even a modest per-song
    /// render cost) and plays the first one briefly on the real output
    /// device.
    #[test]
    #[ignore]
    fn real_songs_render_and_reach_the_audio_device() {
        const SAMPLE_SIZE: usize = 25;

        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let path = std::env::var("KUMA_SOUNDFONT").unwrap();
        let player = Player::default();
        let started = std::time::Instant::now();
        let font = player.sound_font(&path).unwrap();
        println!("soundfont load {:?}", started.elapsed());
        let songs = list_songs(root.clone()).unwrap();
        let root = PathBuf::from(root);
        let sample: Vec<_> = songs
            .iter()
            .step_by((songs.len() / SAMPLE_SIZE).max(1))
            .take(SAMPLE_SIZE)
            .collect();

        let (mut silent, mut slowest, mut parse_failures) = (0, 0.0_f64, 0);
        let mut first_playable = None;
        for entry in &sample {
            let read = |kind, ext| {
                fs::read(song_path(&root, kind, &entry.folder, &entry.id, ext)).unwrap()
            };
            let Ok(ncn) = load_ncn(&read("SONG", "mid"), &read("LYRICS", "lyr"), &read("CURSOR", "cur"))
            else {
                parse_failures += 1;
                continue;
            };
            let mut synth =
                SoundFontSynth::with_sound_font(&font, &ncn.song, 48_000, BLOCK_FRAMES).unwrap();
            let mut block = [0.0_f32; BLOCK_FRAMES * 2];
            let mut peak = 0.0_f32;
            let clock = std::time::Instant::now();
            // The first 10 seconds of audio.
            for _ in 0..(10 * 48_000 / BLOCK_FRAMES) {
                synth.render(&mut block, BLOCK_FRAMES);
                peak = block.iter().fold(peak, |p, s| p.max(s.abs()));
            }
            slowest = slowest.max(clock.elapsed().as_secs_f64() / 10.0);
            silent += usize::from(peak == 0.0);
            first_playable.get_or_insert(*entry);
        }
        println!(
            "sample {} parse_failures {parse_failures} silent {silent} worst render load {slowest:.3}",
            sample.len()
        );

        let entry = first_playable.expect("at least one sampled song should parse");
        let read = |kind, ext| {
            fs::read(song_path(&root, kind, &entry.folder, &entry.id, ext)).unwrap()
        };
        let ncn = load_ncn(
            &read("SONG", "mid"),
            &read("LYRICS", "lyr"),
            &read("CURSOR", "cur"),
        )
        .unwrap();
        let frames = Arc::new(AtomicU64::new(0));
        let (_playback, rate) = start(&font, &ncn.song, frames.clone(), Arc::default()).unwrap();
        thread::sleep(std::time::Duration::from_secs(2));
        let seconds = frames.load(Ordering::Relaxed) as f64 / f64::from(rate);
        println!("device rate {rate}, rendered {seconds:.2}s in 2s");
        assert!(seconds > 1.0);
    }

    #[test]
    fn path_like_song_names_are_rejected() {
        assert!(safe_name("..").is_err());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("10015013").is_ok());
    }
}
