//! Standard MIDI File karaoke adapter for KUMA.

use std::{error::Error, fmt};

use encoding_rs::WINDOWS_874;
use kuma_audio::Source;
use midly::{
    num::{u24, u7},
    MetaMessage, MidiMessage, Smf, TrackEventKind,
};

/// One lyric syllable or word, positioned on the SMF delta-time clock.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LyricEvent {
    pub tick: u32,
    pub text: String,
}

/// Parsed MIDI data and the karaoke lyrics extracted from its tracks.
///
/// `smf` is made static after loading so later playback code can freely own
/// and transform its note and tempo events. `midly` intentionally clears
/// borrowed meta-message bytes when making an SMF static, so lyric text is
/// copied into `lyrics` first.
#[derive(Debug)]
pub struct Song {
    pub smf: Smf<'static>,
    pub lyrics: Vec<LyricEvent>,
}

/// Errors raised while loading a karaoke MIDI file.
#[derive(Debug)]
pub enum MidiError {
    InvalidSmf(String),
    InvalidLyricEncoding { tick: u32 },
}

impl fmt::Display for MidiError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidSmf(message) => write!(formatter, "invalid Standard MIDI File: {message}"),
            Self::InvalidLyricEncoding { tick } => {
                write!(
                    formatter,
                    "lyric at tick {tick} is not valid UTF-8 or Windows-874/TIS-620"
                )
            }
        }
    }
}

impl Error for MidiError {}

#[derive(Debug)]
struct RawLyric {
    tick: u32,
    text: String,
    is_lyric: bool,
}

/// Loads an SMF (`.mid` or `.kar`) and extracts its timed karaoke lyrics.
///
/// Lyric meta events take precedence over generic text meta events at the same
/// tick. `encoding_rs` follows the WHATWG Encoding Standard, where TIS-620 is
/// unified into `WINDOWS_874`; Windows-874 is a strict superset of TIS-620, so
/// one strict decode covers both required Thai legacy encodings.
pub fn load(bytes: &[u8]) -> Result<Song, MidiError> {
    let smf = Smf::parse(bytes).map_err(|error| MidiError::InvalidSmf(format!("{error:?}")))?;
    let lyrics = collect_lyrics(&smf)?;

    Ok(Song {
        smf: smf.make_static(),
        lyrics,
    })
}

fn collect_lyrics(smf: &Smf<'_>) -> Result<Vec<LyricEvent>, MidiError> {
    let mut raw_lyrics = Vec::new();

    for track in &smf.tracks {
        let mut tick = 0_u32;
        for event in track {
            tick = tick.saturating_add(event.delta.as_int());
            let (bytes, is_lyric) = match &event.kind {
                TrackEventKind::Meta(MetaMessage::Lyric(bytes)) => (*bytes, true),
                TrackEventKind::Meta(MetaMessage::Text(bytes)) => (*bytes, false),
                _ => continue,
            };

            raw_lyrics.push(RawLyric {
                tick,
                text: decode_lyric(bytes, tick)?,
                is_lyric,
            });
        }
    }

    raw_lyrics.sort_by_key(|event| event.tick);
    let mut lyric_ticks: Vec<u32> = raw_lyrics
        .iter()
        .filter(|event| event.is_lyric)
        .map(|event| event.tick)
        .collect();
    lyric_ticks.dedup();

    Ok(raw_lyrics
        .into_iter()
        .filter(|event| event.is_lyric || lyric_ticks.binary_search(&event.tick).is_err())
        .map(|event| LyricEvent {
            tick: event.tick,
            text: event.text,
        })
        .collect())
}

fn decode_lyric(bytes: &[u8], tick: u32) -> Result<String, MidiError> {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok(text.to_owned());
    }

    WINDOWS_874
        .decode_without_bom_handling_and_without_replacement(bytes)
        .map(|text| text.into_owned())
        .ok_or(MidiError::InvalidLyricEncoding { tick })
}

/// Transposes note-on and note-off events, excluding MIDI channel 10.
///
/// The public request protocol permits only `-12..=12`; out-of-range values
/// are clamped to that protocol range before MIDI key clamping is applied.
pub fn transpose(song: &mut Song, semitones: i32) {
    let semitones = semitones.clamp(-12, 12);

    for track in &mut song.smf.tracks {
        for event in track {
            let TrackEventKind::Midi { channel, message } = &mut event.kind else {
                continue;
            };
            if channel.as_int() == 9 {
                continue;
            }

            let key = match message {
                MidiMessage::NoteOn { key, .. } | MidiMessage::NoteOff { key, .. } => key,
                _ => continue,
            };
            *key = u7::new((i32::from(key.as_int()) + semitones).clamp(0, 127) as u8);
        }
    }
}

/// Scales SMF tempo meta events. A factor above one makes playback faster.
///
/// The public request protocol permits only `0.5..=2.0`; non-finite factors
/// are ignored and finite out-of-range values are clamped to that range.
pub fn scale_tempo(song: &mut Song, factor: f64) {
    if !factor.is_finite() {
        return;
    }
    let factor = factor.clamp(0.5, 2.0);

    for track in &mut song.smf.tracks {
        for event in track {
            let TrackEventKind::Meta(MetaMessage::Tempo(tempo)) = &mut event.kind else {
                continue;
            };
            let scaled = (f64::from(tempo.as_int()) / factor)
                .round()
                .clamp(0.0, f64::from(0xFF_FFFF));
            *tempo = u24::new(scaled as u32);
        }
    }
}

/// Returns at most `window` lyric events at or immediately after `tick`.
pub fn current_lyrics_at(song: &Song, tick: u32, window: usize) -> &[LyricEvent] {
    let start = song.lyrics.partition_point(|event| event.tick < tick);
    let end = start.saturating_add(window).min(song.lyrics.len());
    &song.lyrics[start..end]
}

/// Silent MIDI source placeholder until the SoundFont renderer is attached.
pub struct MidiPlayer {
    song: Song,
    frame_position: u64,
}

impl MidiPlayer {
    pub fn new(song: Song) -> Self {
        Self {
            song,
            frame_position: 0,
        }
    }

    pub fn song(&self) -> &Song {
        &self.song
    }

    pub fn position_frames(&self) -> u64 {
        self.frame_position
    }
}

impl Source for MidiPlayer {
    fn render(&mut self, out: &mut [f32], frames: usize) {
        out[..frames * 2].fill(0.0);
        self.frame_position = self.frame_position.saturating_add(frames as u64);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use midly::{
        num::{u15, u28, u4},
        Format, Header, Timing, TrackEvent,
    };

    fn fixture() -> Vec<u8> {
        // "กาย" in TIS-620 / Windows-874: ก=A1, า=D2, ย=C2.
        const THAI_LYRIC_TIS_620: &[u8] = b"\xA1\xD2\xC2";
        let smf = Smf {
            header: Header::new(Format::Parallel, Timing::Metrical(u15::new(480))),
            tracks: vec![
                vec![
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Meta(MetaMessage::Tempo(u24::new(500_000))),
                    },
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Meta(MetaMessage::Text(b"fallback")),
                    },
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
                        kind: TrackEventKind::Meta(MetaMessage::Lyric(THAI_LYRIC_TIS_620)),
                    },
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(0),
                            message: MidiMessage::NoteOn {
                                key: u7::new(124),
                                vel: u7::new(100),
                            },
                        },
                    },
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(0),
                            message: MidiMessage::NoteOn {
                                key: u7::new(3),
                                vel: u7::new(100),
                            },
                        },
                    },
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
                    },
                ],
                vec![
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Meta(MetaMessage::Lyric(b"preferred")),
                    },
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(9),
                            message: MidiMessage::NoteOn {
                                key: u7::new(60),
                                vel: u7::new(100),
                            },
                        },
                    },
                    TrackEvent {
                        delta: u28::new(120),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(9),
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
                ],
            ],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");
        bytes
    }

    fn note_on_keys(song: &Song) -> Vec<(u8, u8)> {
        song.smf
            .tracks
            .iter()
            .flat_map(|track| track.iter())
            .filter_map(|event| match &event.kind {
                TrackEventKind::Midi {
                    channel,
                    message: MidiMessage::NoteOn { key, .. },
                } => Some((channel.as_int(), key.as_int())),
                _ => None,
            })
            .collect()
    }

    fn tempos(song: &Song) -> Vec<u32> {
        song.smf
            .tracks
            .iter()
            .flat_map(|track| track.iter())
            .filter_map(|event| match &event.kind {
                TrackEventKind::Meta(MetaMessage::Tempo(tempo)) => Some(tempo.as_int()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn load_decodes_tis_620_lyrics_and_prefers_lyric_over_text() {
        let song = load(&fixture()).expect("fixture loads");

        assert_eq!(
            song.lyrics,
            vec![
                LyricEvent {
                    tick: 0,
                    text: "preferred".to_owned(),
                },
                LyricEvent {
                    tick: 120,
                    text: "กาย".to_owned(),
                },
            ]
        );
        assert_eq!(current_lyrics_at(&song, 120, 1)[0].text, "กาย");
    }

    #[test]
    fn transpose_shifts_notes_but_not_channel_ten() {
        let mut song = load(&fixture()).expect("fixture loads");
        transpose(&mut song, 5);

        assert_eq!(
            note_on_keys(&song),
            vec![(0, 65), (0, 127), (0, 8), (9, 60)]
        );
    }

    #[test]
    fn transpose_clamps_midi_key_boundaries() {
        let mut song = load(&fixture()).expect("fixture loads");
        transpose(&mut song, -5);

        assert_eq!(
            note_on_keys(&song),
            vec![(0, 55), (0, 119), (0, 0), (9, 60)]
        );
    }

    #[test]
    fn scale_tempo_makes_a_factor_of_two_twice_as_fast() {
        let mut song = load(&fixture()).expect("fixture loads");
        scale_tempo(&mut song, 2.0);

        assert_eq!(tempos(&song), vec![250_000]);
    }

    #[test]
    fn midi_player_renders_silence_and_advances_position() {
        let mut player = MidiPlayer::new(load(&fixture()).expect("fixture loads"));
        let mut out = [1.0; 8];

        player.render(&mut out, 4);

        assert_eq!(out, [0.0; 8]);
        assert_eq!(player.position_frames(), 4);
    }
}
