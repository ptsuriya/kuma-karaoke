//! Loudness matching for MIDI songs.
//!
//! Each song is rendered offline once, on a worker thread (never the audio
//! callback), and its integrated loudness (EBU R128 / ITU-R BS.1770) measured
//! with the `ebur128` crate. The deck trim then brings it to
//! [`TARGET_LUFS`]. Results are cached per song next to the catalog cache, so
//! a song is measured only once. A song that has no measurement yet starts at
//! the median of the songs measured before it.

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
    time::SystemTime,
};

use ebur128::{EbuR128, Mode};
use kuma_audio::Source;
use kuma_midi::NcnSong;
use kuma_synth::{SoundFont, SoundFontSynth};
use serde::{Deserialize, Serialize};

use super::{audio::BLOCK_FRAMES, catalog::loudness_cache_path, tempo::TempoMap};

/// Target integrated loudness for MIDI songs. YouTube plays loud music at
/// about -14 LUFS; -16 leaves the limiter some headroom, and the UI lowers
/// YouTube by the 2 dB difference with the IFrame API's `setVolume`.
pub(crate) const TARGET_LUFS: f64 = -16.0;
/// Seconds of the song measured, starting after the intro.
pub(crate) const MEASURE_S: f64 = 60.0;
/// Longest intro skipped before measuring.
const MAX_INTRO_S: f64 = 30.0;
/// Largest boost and cut the trim applies, so a nearly silent or broken
/// measurement cannot produce an extreme gain.
const MAX_BOOST_DB: f64 = 12.0;
const MAX_CUT_DB: f64 = 18.0;

/// Renders `seconds` of `source` and returns its integrated loudness in LUFS,
/// or `None` when nothing above the absolute gate was heard.
pub(crate) fn integrated_lufs(
    source: &mut dyn Source,
    sample_rate: u32,
    seconds: f64,
) -> Option<f64> {
    let mut meter = EbuR128::new(2, sample_rate.max(1), Mode::I).ok()?;
    let total = (seconds.max(0.0) * f64::from(sample_rate)).round() as usize;
    let mut block = vec![0.0_f32; BLOCK_FRAMES * 2];
    let mut rendered = 0;
    while rendered < total && !source.is_finished() {
        let frames = (total - rendered).min(BLOCK_FRAMES);
        source.render(&mut block[..frames * 2], frames);
        meter.add_frames_f32(&block[..frames * 2]).ok()?;
        rendered += frames;
    }
    meter
        .loudness_global()
        .ok()
        .filter(|lufs| lufs.is_finite())
}

/// Linear trim that brings a song measured at `lufs` to [`TARGET_LUFS`].
pub(crate) fn gain_for(lufs: f64) -> f32 {
    let db = (TARGET_LUFS - lufs).clamp(-MAX_CUT_DB, MAX_BOOST_DB);
    10.0_f64.powf(db / 20.0) as f32
}

/// Seconds before the first sung line. NCN lyrics open with title and credit
/// lines and mark where singing starts with `>>`, so the intro ends at the
/// first character after the first `>>`. Without that marker, the song is
/// measured from its first note.
fn intro_seconds(ncn: &NcnSong) -> f64 {
    let Ok(tempo) = TempoMap::new(&ncn.song) else {
        return 0.0;
    };
    let sung = ncn.lines.iter().find_map(|line| {
        if !line.text.trim_start().starts_with(">>") {
            return None;
        }
        // Lyrics are single-byte Windows-874, one tick per character.
        let start = line
            .text
            .chars()
            .position(|c| c != '>' && !c.is_whitespace())?;
        line.char_ticks.get(start).copied()
    });
    sung.or_else(|| kuma_midi::first_note_tick(&ncn.song))
        .map_or(0.0, |tick| tempo.seconds(tick))
}

/// Measures a song: skips the intro with every channel muted (cheap, since
/// no voices sound), then renders [`MEASURE_S`] seconds of the full mix.
pub(crate) fn measure_song(
    sound_font: &Arc<SoundFont>,
    ncn: &NcnSong,
    sample_rate: u32,
) -> Option<f64> {
    let mut synth =
        SoundFontSynth::with_sound_font(sound_font, &ncn.song, sample_rate, BLOCK_FRAMES).ok()?;
    let controls = synth.controls();
    let all: Vec<u8> = (0..16).collect();
    controls.set(0, &all);
    super::audio::trim_source(&mut synth, intro_seconds(ncn).min(MAX_INTRO_S), sample_rate);
    controls.set(0, &[]);
    integrated_lufs(&mut synth, sample_rate, MEASURE_S)
}

/// A song file identity: its catalog path plus size and modification time,
/// so an edited `.mid` is measured again.
pub(crate) struct SongKey {
    name: String,
    modified: SystemTime,
    len: u64,
}

impl SongKey {
    pub(crate) fn new(path: &Path, folder: &str, mid: &str) -> Option<Self> {
        let metadata = fs::metadata(path).ok()?;
        Some(Self {
            name: format!("{folder}/{mid}"),
            modified: metadata.modified().ok()?,
            len: metadata.len(),
        })
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    lufs: f64,
    modified: SystemTime,
    len: u64,
}

/// One gain cell per loaded copy of a song, updated when its measurement
/// finishes. Stored as `f32` bits.
pub(crate) type GainCell = Arc<AtomicU32>;

pub(crate) fn gain_cell(gain: f32) -> GainCell {
    Arc::new(AtomicU32::new(gain.to_bits()))
}

pub(crate) fn read_gain(cell: &GainCell) -> f32 {
    f32::from_bits(cell.load(Ordering::Relaxed))
}

/// Per-library loudness cache plus the measurements in progress.
#[derive(Default)]
pub(crate) struct LoudnessCache {
    root: Option<PathBuf>,
    entries: HashMap<String, Entry>,
    /// Songs being measured, with every gain cell waiting for the result.
    measuring: HashMap<String, Vec<GainCell>>,
}

/// What [`LoudnessCache::start`] decided for one loaded song.
pub(crate) struct Start {
    /// Trim to use from the first frame.
    pub(crate) gain: f32,
    /// The caller must measure the song and call [`LoudnessCache::finish`].
    pub(crate) measure: bool,
}

impl LoudnessCache {
    fn use_root(&mut self, root: &Path) {
        if self.root.as_deref() == Some(root) {
            return;
        }
        self.entries = fs::read(loudness_cache_path(root))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        self.measuring.clear();
        self.root = Some(root.to_owned());
    }

    fn cached(&self, key: &SongKey) -> Option<f64> {
        self.entries
            .get(&key.name)
            .filter(|entry| entry.modified == key.modified && entry.len == key.len)
            .map(|entry| entry.lufs)
    }

    /// Median loudness of the songs measured so far.
    pub(crate) fn median_lufs(&self) -> Option<f64> {
        median(self.entries.values().map(|entry| entry.lufs).collect())
    }

    /// Decides the starting trim for a song whose gain lives in `cell`, and
    /// whether it still needs measuring. A song already being measured only
    /// registers `cell` for that result.
    pub(crate) fn start(&mut self, root: &Path, key: Option<&SongKey>, cell: &GainCell) -> Start {
        self.use_root(root);
        if let Some(lufs) = key.and_then(|key| self.cached(key)) {
            return Start {
                gain: gain_for(lufs),
                measure: false,
            };
        }
        let gain = self.median_lufs().map_or(1.0, gain_for);
        let Some(key) = key else {
            return Start {
                gain,
                measure: true,
            };
        };
        let waiting = self.measuring.entry(key.name.clone()).or_default();
        let measure = waiting.is_empty();
        waiting.push(cell.clone());
        Start { gain, measure }
    }

    /// Stores a finished measurement, updates every waiting gain cell and
    /// returns whether any cell changed.
    pub(crate) fn finish(
        &mut self,
        root: &Path,
        key: Option<&SongKey>,
        cell: &GainCell,
        lufs: Option<f64>,
    ) -> bool {
        let mut cells = vec![cell.clone()];
        if self.root.as_deref() == Some(root)
            && let Some(key) = key
        {
            cells.extend(self.measuring.remove(&key.name).unwrap_or_default());
            if let Some(lufs) = lufs {
                self.entries.insert(
                    key.name.clone(),
                    Entry {
                        lufs,
                        modified: key.modified,
                        len: key.len,
                    },
                );
                if let Ok(bytes) = serde_json::to_vec(&self.entries) {
                    let _ = fs::write(loudness_cache_path(root), bytes);
                }
            }
        }
        let Some(lufs) = lufs else { return false };
        let bits = gain_for(lufs).to_bits();
        let mut changed = false;
        for cell in cells {
            changed |= cell.swap(bits, Ordering::Relaxed) != bits;
        }
        changed
    }
}

fn median(mut values: Vec<f64>) -> Option<f64> {
    values.retain(|value| value.is_finite());
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    Some(if values.len() % 2 == 0 {
        (values[middle - 1] + values[middle]) / 2.0
    } else {
        values[middle]
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;
    use std::path::PathBuf;

    /// A stereo sine of fixed amplitude: at 997 Hz on both channels, its
    /// BS.1770 loudness is 20·log10(amplitude) LUFS (0 dBFS gives 0 LUFS).
    struct Sine {
        amplitude: f64,
        frequency: f64,
        rate: f64,
        frame: u64,
    }

    impl Source for Sine {
        fn render(&mut self, out: &mut [f32], frames: usize) {
            for frame in out[..frames * 2].chunks_exact_mut(2) {
                let value = self.amplitude
                    * (TAU * self.frequency * self.frame as f64 / self.rate).sin();
                frame.fill(value as f32);
                self.frame += 1;
            }
        }
    }

    fn sine(amplitude: f64) -> Sine {
        Sine {
            amplitude,
            frequency: 997.0,
            rate: 48_000.0,
            frame: 0,
        }
    }

    #[test]
    fn sine_of_known_level_measures_its_loudness() {
        for (amplitude, expected) in [(1.0, 0.0), (0.1, -20.0), (10.0_f64.powf(-16.0 / 20.0), -16.0)] {
            let lufs = integrated_lufs(&mut sine(amplitude), 48_000, 10.0).unwrap();
            assert!(
                (lufs - expected).abs() < 0.1,
                "amplitude {amplitude}: {lufs} LUFS, expected {expected}"
            );
        }
    }

    #[test]
    fn measured_trim_brings_the_sine_to_the_target() {
        let mut quiet = sine(0.05);
        let lufs = integrated_lufs(&mut quiet, 48_000, 10.0).unwrap();
        let gain = f64::from(gain_for(lufs));
        let mut trimmed = sine(0.05 * gain);
        let after = integrated_lufs(&mut trimmed, 48_000, 10.0).unwrap();
        assert!((after - TARGET_LUFS).abs() < 0.1, "{after} LUFS after trim");
    }

    #[test]
    fn silence_has_no_loudness_and_gain_is_bounded() {
        assert_eq!(integrated_lufs(&mut sine(0.0), 48_000, 5.0), None);
        assert!((gain_for(-80.0) - 10.0_f32.powf(12.0 / 20.0)).abs() < 1e-4);
        assert!((gain_for(5.0) - 10.0_f32.powf(-18.0 / 20.0)).abs() < 1e-4);
        assert_eq!(gain_for(TARGET_LUFS), 1.0);
    }

    /// Render-time check on the real library (needs KUMA_NCN_ROOT and
    /// KUMA_SOUNDFONT, so ignored in CI). Run with a release build:
    /// `cargo test --release -p kuma-desktop real_song_loudness -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_song_loudness_render_time() {
        use crate::player::catalog::{companion_path, list_songs_inner};
        use std::time::Instant;

        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let font_path = std::env::var("KUMA_SOUNDFONT").unwrap();
        let font = kuma_synth::load_sound_font(&fs::read(font_path).unwrap()).unwrap();
        let songs = list_songs_inner(root.clone()).unwrap();
        let root = PathBuf::from(root);
        let mut times = Vec::new();
        for entry in songs.iter().filter(|song| song.playable).step_by(songs.len() / 12 + 1) {
            let read = |kind: &str, name: &str| {
                fs::read(companion_path(&root, kind, &entry.folder, name).unwrap()).unwrap()
            };
            let Ok(ncn) = kuma_midi::load_ncn(
                &read("SONG", &entry.mid),
                &read("LYRICS", &entry.lyr),
                &read("CURSOR", &entry.cur),
            ) else {
                continue;
            };
            let started = Instant::now();
            let lufs = measure_song(&font, &ncn, 48_000);
            let elapsed = started.elapsed().as_secs_f64();
            times.push(elapsed);
            println!(
                "{}/{} intro {:.1}s: {:?} LUFS, gain {:+.1} dB, {:.2}s",
                entry.folder,
                entry.mid,
                intro_seconds(&ncn),
                lufs.map(|v| (v * 10.0).round() / 10.0),
                lufs.map_or(0.0, |v| 20.0 * f64::from(gain_for(v)).log10()),
                elapsed
            );
        }
        times.sort_by(f64::total_cmp);
        println!("songs {}, median {:.2}s, max {:.2}s", times.len(), times[times.len() / 2], times[times.len() - 1]);
    }

    #[test]
    fn median_of_earlier_songs() {
        assert_eq!(median(vec![]), None);
        assert_eq!(median(vec![-20.0, -10.0, -14.0]), Some(-14.0));
        assert_eq!(median(vec![-20.0, -10.0, -14.0, -12.0]), Some(-13.0));
    }

    #[test]
    fn cache_falls_back_to_the_median_then_remembers_each_song() {
        let dir = std::env::temp_dir().join(format!("kuma-loudness-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let _ = fs::remove_file(loudness_cache_path(&dir));
        let file = dir.join("song.mid");
        fs::write(&file, b"MThd").unwrap();
        let key = |name: &str| SongKey::new(&file, "A", name).unwrap();

        let mut cache = LoudnessCache::default();
        let first = gain_cell(1.0);
        let start = cache.start(&dir, Some(&key("1.mid")), &first);
        assert!(start.measure);
        assert_eq!(start.gain, 1.0, "no earlier songs: unity gain");
        // Re-preparing the same song while it is measured waits for that result.
        let again = gain_cell(1.0);
        assert!(!cache.start(&dir, Some(&key("1.mid")), &again).measure);
        assert!(cache.finish(&dir, Some(&key("1.mid")), &first, Some(-22.0)));
        assert_eq!(read_gain(&again), gain_for(-22.0));

        let second = gain_cell(1.0);
        let start = cache.start(&dir, Some(&key("2.mid")), &second);
        assert!(start.measure);
        assert_eq!(start.gain, gain_for(-22.0), "median of earlier songs");
        cache.finish(&dir, Some(&key("2.mid")), &second, Some(-10.0));

        // A fresh cache reads the file written next to the catalog cache.
        let mut reloaded = LoudnessCache::default();
        let start = reloaded.start(&dir, Some(&key("2.mid")), &gain_cell(1.0));
        assert!(!start.measure);
        assert_eq!(start.gain, gain_for(-10.0));
        assert_eq!(reloaded.median_lufs(), Some(-16.0));
        let _ = fs::remove_dir_all(&dir);
    }
}
