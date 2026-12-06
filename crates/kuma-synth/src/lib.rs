//! SoundFont-backed MIDI rendering for KUMA.

use std::{error::Error, fmt, sync::Arc};

use kuma_audio::Source;
use rustysynth::{MidiFile, MidiFileSequencer, Synthesizer, SynthesizerSettings};

/// Errors raised while preparing a SoundFont-backed MIDI source.
#[derive(Debug)]
pub enum SynthError {
    /// The transformed `midly` SMF could not be written back to MIDI bytes.
    SmfSerialization(String),
    /// RustySynth rejected the supplied SoundFont bytes.
    SoundFont(String),
    /// RustySynth rejected the re-serialized MIDI bytes.
    MidiFile(String),
    /// The renderer could not be created with the requested settings.
    Construction(String),
}

impl fmt::Display for SynthError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SmfSerialization(message) => write!(
                formatter,
                "could not serialize Standard MIDI File: {message}"
            ),
            Self::SoundFont(message) => write!(formatter, "could not load SoundFont: {message}"),
            Self::MidiFile(message) => {
                write!(formatter, "could not load Standard MIDI File: {message}")
            }
            Self::Construction(message) => write!(
                formatter,
                "could not construct SoundFont synthesizer: {message}"
            ),
        }
    }
}

impl Error for SynthError {}

/// Parses SoundFont bytes once so several songs can share the result.
pub fn load_sound_font(bytes: &[u8]) -> Result<Arc<SoundFont>, SynthError> {
    let mut reader = bytes;
    SoundFont::new(&mut reader)
        .map(Arc::new)
        .map_err(|error| SynthError::SoundFont(format!("{error:?}")))
}

pub use rustysynth::SoundFont;

/// A prepared, stereo SoundFont renderer for a transformed karaoke MIDI song.
///
/// RustySynth's [`MidiFileSequencer`] owns its [`Synthesizer`], so keeping the
/// sequencer here keeps both parts together without a self-reference. The
/// buffers are allocated in [`SoundFontSynth::new`], never in [`Source::render`].
pub struct SoundFontSynth {
    sequencer: MidiFileSequencer,
    left: Vec<f32>,
    right: Vec<f32>,
    max_block_frames: usize,
    used_original_bytes: bool,
}

impl SoundFontSynth {
    /// Prepares a SoundFont synthesizer for `song`.
    ///
    /// `song.smf` is the source of note playback: pitch and tempo adjustments
    /// made by `kuma-midi` are baked into these MIDI bytes before RustySynth
    /// parses them. Lyrics remain owned by `kuma-midi`.
    pub fn new(
        soundfont_bytes: &[u8],
        song: &kuma_midi::Song,
        sample_rate: u32,
        max_block_frames: usize,
    ) -> Result<Self, SynthError> {
        let sound_font = load_sound_font(soundfont_bytes)?;
        Self::with_sound_font(&sound_font, song, sample_rate, max_block_frames)
    }

    /// Same as [`Self::new`], reusing an already parsed SoundFont.
    ///
    /// Surveying the real NCN library found a small fraction (about 0.8%) of
    /// real-world files where `midly` can re-parse its own `write_std`
    /// output just fine, but RustySynth's own, stricter MIDI reader rejects
    /// it with an EOF error - the two libraries disagree about something in
    /// `write_std`'s re-encoding that neither considers a bug in isolation.
    /// Rather than fail playback entirely for those songs, fall back to the
    /// original, untransformed bytes RustySynth was always going to accept
    /// (confirmed during that same survey: RustySynth accepts every original
    /// file that failed only after the transform-and-reserialize step). This
    /// means `pitchAdj`/`tempoAdj` are silently not applied for that small
    /// minority of songs rather than the song failing to play at all.
    pub fn with_sound_font(
        sound_font: &Arc<SoundFont>,
        song: &kuma_midi::Song,
        sample_rate: u32,
        max_block_frames: usize,
    ) -> Result<Self, SynthError> {
        let sample_rate = i32::try_from(sample_rate)
            .map_err(|_| SynthError::Construction("sample rate exceeds i32::MAX".to_owned()))?;
        if sample_rate <= 0 {
            return Err(SynthError::Construction(
                "sample rate must be greater than zero".to_owned(),
            ));
        }

        let (midi_file, used_original_bytes) = parse_transformed_or_original(song)?;
        let midi_file = Arc::new(midi_file);

        let settings = SynthesizerSettings::new(sample_rate);
        let synthesizer = Synthesizer::new(sound_font, &settings)
            .map_err(|error| SynthError::Construction(format!("{error:?}")))?;
        let mut sequencer = MidiFileSequencer::new(synthesizer);
        sequencer.play(&midi_file, false);

        let max_block_frames = max_block_frames.max(1);
        Ok(Self {
            sequencer,
            left: vec![0.0; max_block_frames],
            right: vec![0.0; max_block_frames],
            max_block_frames,
            used_original_bytes,
        })
    }

    /// Whether playback fell back to the original, untransformed MIDI bytes.
    pub fn used_original_bytes(&self) -> bool {
        self.used_original_bytes
    }

    /// Immediately stops this song and resets the synthesizer's controller
    /// state. A04 deck handoff calls this before replacing a source so held
    /// notes, sustain, program changes, and other channel state cannot leak.
    ///
    /// RustySynth keeps the synthesizer inside `MidiFileSequencer` and exposes
    /// it only immutably; its public `stop` method resets that owned synth.
    pub fn all_notes_off(&mut self) {
        self.sequencer.stop();
    }

    fn render_chunk(&mut self, out: &mut [f32], frames: usize) {
        if self.sequencer.end_of_sequence() {
            out.fill(0.0);
            return;
        }

        self.sequencer
            .render(&mut self.left[..frames], &mut self.right[..frames]);
        for frame in 0..frames {
            let index = frame * 2;
            out[index] = self.left[frame];
            out[index + 1] = self.right[frame];
        }
    }
}

impl Source for SoundFontSynth {
    fn render(&mut self, out: &mut [f32], frames: usize) {
        let out = &mut out[..frames * 2];
        let mut rendered = 0;
        while rendered < frames {
            let chunk_frames = (frames - rendered).min(self.max_block_frames);
            let start = rendered * 2;
            self.render_chunk(&mut out[start..start + chunk_frames * 2], chunk_frames);
            rendered += chunk_frames;
        }
    }

    fn is_finished(&self) -> bool {
        self.sequencer.end_of_sequence()
    }
}

fn serialize_song(song: &kuma_midi::Song) -> Result<Vec<u8>, SynthError> {
    let mut serialized = Vec::new();
    song.smf
        .write_std(&mut serialized)
        .map_err(|error| SynthError::SmfSerialization(format!("{error:?}")))?;
    Ok(serialized)
}

/// Tries RustySynth's own MIDI parser on `song`'s transformed-and-reserialized
/// bytes first (so a transpose/tempo-scale actually takes effect); if
/// RustySynth rejects those bytes, falls back to parsing `song.original`
/// directly instead of failing the whole song. `song.original` is expected to
/// already have been accepted once (by `kuma_midi::load`'s `midly::Smf::parse`
/// call), but RustySynth's own, independent parser is tried on it too rather
/// than assumed to succeed.
fn parse_transformed_or_original(song: &kuma_midi::Song) -> Result<(MidiFile, bool), SynthError> {
    if let Ok(serialized) = serialize_song(song) {
        let mut reader = serialized.as_slice();
        if let Ok(midi_file) = MidiFile::new(&mut reader) {
            return Ok((midi_file, false));
        }
    }

    let mut reader = song.original.as_slice();
    MidiFile::new(&mut reader)
        .map(|midi_file| (midi_file, true))
        .map_err(|error| SynthError::MidiFile(format!("{error:?}")))
}

#[cfg(test)]
mod tests {
    use std::{env, fs};

    use super::*;
    use kuma_midi::load;
    use midly::{
        num::{u15, u28, u4, u7},
        Format, Header, MetaMessage, MidiMessage, Smf, Timing, TrackEvent, TrackEventKind,
    };

    fn fixture() -> Vec<u8> {
        let smf = Smf {
            header: Header::new(Format::SingleTrack, Timing::Metrical(u15::new(480))),
            tracks: vec![vec![
                TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Midi {
                        channel: u4::new(0),
                        message: MidiMessage::NoteOn {
                            key: u7::new(60),
                            vel: u7::new(100),
                        },
                    },
                },
                TrackEvent {
                    delta: u28::new(120),
                    kind: TrackEventKind::Midi {
                        channel: u4::new(0),
                        message: MidiMessage::NoteOff {
                            key: u7::new(60),
                            vel: u7::new(0),
                        },
                    },
                },
                TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
                },
            ]],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");
        bytes
    }

    #[test]
    fn song_smf_reserializes_with_its_note_events() {
        let song = load(&fixture()).expect("fixture loads");
        let serialized = serialize_song(&song).expect("song SMF serializes");

        let round_tripped = Smf::parse(&serialized).expect("serialized SMF parses");
        let notes: Vec<_> = round_tripped.tracks[0]
            .iter()
            .filter_map(|event| match &event.kind {
                TrackEventKind::Midi {
                    channel,
                    message: MidiMessage::NoteOn { key, vel },
                } => Some((channel.as_int(), key.as_int(), vel.as_int())),
                _ => None,
            })
            .collect();

        assert_eq!(notes, vec![(0, 60, 100)]);
    }

    #[test]
    fn renders_audio_when_test_soundfont_is_provided() {
        let path = match env::var("KUMA_TEST_SF2_PATH") {
            Ok(path) => path,
            Err(_) => {
                eprintln!("skipping SoundFont render test: KUMA_TEST_SF2_PATH is not set");
                return;
            }
        };
        let soundfont = fs::read(path).expect("test SoundFont is readable");
        let song = load(&fixture()).expect("fixture loads");
        let mut synth = SoundFontSynth::new(&soundfont, &song, 48_000, 128)
            .expect("test SoundFont and fixture are compatible");
        let mut out = vec![0.0; 128 * 2];

        synth.render(&mut out, 128);

        assert!(out.iter().all(|sample| sample.is_finite()));
        assert!(out.iter().any(|sample| *sample != 0.0));
    }

    /// Diagnostic for a real MIDI file that `rustysynth::MidiFile::new`
    /// rejects after `kuma-midi`'s re-serialization round trip, even though
    /// `midly` itself parses the original file fine. Set `KUMA_TEST_MID_PATH`
    /// to a real `.mid` file and run with `--ignored --nocapture`.
    #[test]
    #[ignore]
    fn diagnose_a_real_midi_file_reserialization() {
        let path = env::var("KUMA_TEST_MID_PATH").expect("set KUMA_TEST_MID_PATH");
        let original = fs::read(&path).expect("test MIDI file is readable");

        let song = load(&original).expect("kuma-midi parses the original file");
        println!(
            "original: {} bytes, {} tracks, format {:?}",
            original.len(),
            song.smf.tracks.len(),
            song.smf.header.format
        );

        let serialized = serialize_song(&song).expect("song SMF serializes");
        println!("re-serialized: {} bytes", serialized.len());

        match midly::Smf::parse(&serialized) {
            Ok(parsed) => println!(
                "midly re-parses the re-serialized bytes fine: {} tracks",
                parsed.tracks.len()
            ),
            Err(error) => println!("midly FAILS to re-parse the re-serialized bytes: {error}"),
        }

        let mut reader = serialized.as_slice();
        match rustysynth::MidiFile::new(&mut reader) {
            Ok(_) => println!("rustysynth accepts the re-serialized bytes"),
            Err(error) => println!("rustysynth REJECTS the re-serialized bytes: {error:?}"),
        }

        let mut original_reader = original.as_slice();
        match rustysynth::MidiFile::new(&mut original_reader) {
            Ok(_) => println!("rustysynth accepts the ORIGINAL bytes directly"),
            Err(error) => println!("rustysynth REJECTS the ORIGINAL bytes directly: {error:?}"),
        }
    }

    /// Regression test for a real file known to trigger the
    /// midly-writes-it-fine/RustySynth-rejects-it disagreement (see
    /// `diagnose_a_real_midi_file_reserialization` above and
    /// `parse_transformed_or_original`'s doc comment): set
    /// `KUMA_TEST_PROBLEM_MID_PATH` to such a file and confirm
    /// `parse_transformed_or_original` still succeeds, via its fallback to
    /// `song.original`, instead of failing the song outright.
    #[test]
    #[ignore]
    fn falls_back_to_original_bytes_for_a_known_problem_file() {
        let path = env::var("KUMA_TEST_PROBLEM_MID_PATH")
            .expect("set KUMA_TEST_PROBLEM_MID_PATH to a file rustysynth rejects post-reserialize");
        let original = fs::read(&path).expect("test MIDI file is readable");
        let song = load(&original).expect("kuma-midi parses the original file");

        let serialized = serialize_song(&song).expect("song SMF serializes");
        let mut reader = serialized.as_slice();
        assert!(
            rustysynth::MidiFile::new(&mut reader).is_err(),
            "this file no longer reproduces the disagreement - point \
             KUMA_TEST_PROBLEM_MID_PATH at a different file from \
             find_a_real_midi_file_rustysynth_rejects's output"
        );

        parse_transformed_or_original(&song)
            .expect("parse_transformed_or_original falls back to the original bytes");
    }

    /// Scans every `.mid` under `KUMA_TEST_MID_DIR` (recursively) for files
    /// where rustysynth rejects kuma-midi's re-serialized bytes, printing the
    /// first several failing paths plus their error so a real failing file
    /// can be fed to `diagnose_a_real_midi_file_reserialization` above.
    #[test]
    #[ignore]
    fn find_a_real_midi_file_rustysynth_rejects() {
        fn walk(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            let Ok(entries) = fs::read_dir(dir) else {
                return;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, out);
                } else if path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("mid"))
                {
                    out.push(path);
                }
            }
        }

        let root = env::var("KUMA_TEST_MID_DIR").expect("set KUMA_TEST_MID_DIR");
        let mut paths = Vec::new();
        walk(std::path::Path::new(&root), &mut paths);
        println!("scanning {} MIDI files", paths.len());

        let mut checked = 0;
        let mut failures = 0;
        for path in &paths {
            let Ok(bytes) = fs::read(path) else { continue };
            let Ok(song) = load(&bytes) else { continue };
            let Ok(serialized) = serialize_song(&song) else {
                continue;
            };
            checked += 1;
            let mut reader = serialized.as_slice();
            if let Err(error) = rustysynth::MidiFile::new(&mut reader) {
                failures += 1;
                if failures <= 10 {
                    println!("REJECTED {}: {error:?}", path.display());
                }
            }
        }
        println!("checked {checked}, rejected {failures}");
    }
}
