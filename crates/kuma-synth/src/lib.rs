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
    pub fn with_sound_font(
        sound_font: &Arc<SoundFont>,
        song: &kuma_midi::Song,
        sample_rate: u32,
        max_block_frames: usize,
    ) -> Result<Self, SynthError> {
        let serialized = serialize_song(song)?;
        let sample_rate = i32::try_from(sample_rate)
            .map_err(|_| SynthError::Construction("sample rate exceeds i32::MAX".to_owned()))?;
        if sample_rate <= 0 {
            return Err(SynthError::Construction(
                "sample rate must be greater than zero".to_owned(),
            ));
        }

        let mut midi_reader = serialized.as_slice();
        let midi_file = Arc::new(
            MidiFile::new(&mut midi_reader)
                .map_err(|error| SynthError::MidiFile(format!("{error:?}")))?,
        );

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
        })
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
}

fn serialize_song(song: &kuma_midi::Song) -> Result<Vec<u8>, SynthError> {
    let mut serialized = Vec::new();
    song.smf
        .write_std(&mut serialized)
        .map_err(|error| SynthError::SmfSerialization(format!("{error:?}")))?;
    Ok(serialized)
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
}
