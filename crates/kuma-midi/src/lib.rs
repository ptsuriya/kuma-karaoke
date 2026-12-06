//! Standard MIDI File karaoke adapter for KUMA.

use std::{error::Error, fmt};

use encoding_rs::WINDOWS_874;
use kuma_audio::Source;
use midly::{
    num::{u24, u28, u7},
    MetaMessage, MidiMessage, Smf, TrackEventKind,
};

mod ncn;

pub use ncn::{load_ncn, NcnLine, NcnSong};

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
    /// The exact bytes `load` was given, before any parsing. A rendering
    /// backend can fall back to these when it cannot accept `smf` re-encoded
    /// by `write_std` (see `kuma-synth`'s `SoundFontSynth::new`, which must
    /// fall back for the small fraction of real-world files where rustysynth
    /// and midly's own writer disagree on re-encoded bytes even though midly
    /// itself can re-parse them).
    pub original: Vec<u8>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChannelInfo {
    pub channel: u8,
    pub note_count: u32,
    pub program: Option<u8>,
    pub is_likely_melody: bool,
}

/// Errors raised while loading a karaoke MIDI file.
///
/// Lyric decoding is never a load error (see [`collect_lyrics`]): only a
/// malformed SMF container itself can fail [`load`].
#[derive(Debug)]
pub enum MidiError {
    InvalidSmf(String),
    InvalidNcn(String),
}

impl fmt::Display for MidiError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidSmf(message) => write!(formatter, "invalid Standard MIDI File: {message}"),
            Self::InvalidNcn(message) => write!(formatter, "invalid NCN data: {message}"),
        }
    }
}

impl Error for MidiError {}

#[derive(Debug)]
struct RawLyric<'a> {
    tick: u32,
    bytes: &'a [u8],
    is_lyric: bool,
}

/// Loads an SMF (`.mid` or `.kar`) and extracts its timed karaoke lyrics.
///
/// Lyric meta events take precedence over generic text meta events at the same
/// tick. Every lyric/text byte string in the file is decoded with the SAME
/// encoding, chosen once for the whole file (see [`detect_encoding`]): trying
/// UTF-8 independently per syllable is unsound, because a short Thai
/// TIS-620/Windows-874 byte sequence can easily happen to also be valid
/// (but wrong) UTF-8 - for example the syllable "สด" is `CA B4` in
/// TIS-620/Windows-874, which UTF-8 would decode as the single wrong
/// codepoint U+02B4 instead of raising an error.
pub fn load(bytes: &[u8]) -> Result<Song, MidiError> {
    let smf = Smf::parse(bytes).map_err(|error| MidiError::InvalidSmf(format!("{error:?}")))?;
    let lyrics = collect_lyrics(&smf);

    Ok(Song {
        smf: smf.make_static(),
        lyrics,
        original: bytes.to_vec(),
    })
}

/// Returns a display key name transposed by `semitones`.
///
/// Parses `A`-`G` plus optional `#`/`b` and optional trailing `m` (minor).
/// On parse failure returns `"{original_key} ({semitones:+})"`.
pub fn transposed_key_name(original_key: &str, semitones: i32) -> String {
    let Some((root, minor)) = parse_key_name(original_key) else {
        return format!("{original_key} ({semitones:+})");
    };
    let use_flats = matches!(original_key.trim().trim_end_matches('m').trim(), "Eb" | "Ab" | "Bb" | "Db" | "Gb");
    let idx = ((root as i32 + semitones) % 12 + 12) % 12;
    let name = note_name(idx as u8, use_flats);
    if minor {
        format!("{name}m")
    } else {
        name.to_owned()
    }
}

fn parse_key_name(key: &str) -> Option<(u8, bool)> {
    let key = key.trim();
    let (body, minor) = match key.strip_suffix('m') {
        Some(b) if !b.is_empty() => (b, true),
        _ => (key, false),
    };
    let mut chars = body.chars();
    let letter = chars.next()?;
    let base: i32 = match letter {
        'A' => 9,
        'B' => 11,
        'C' => 0,
        'D' => 2,
        'E' => 4,
        'F' => 5,
        'G' => 7,
        _ => return None,
    };
    let accidental: i32 = match chars.next() {
        None => 0,
        Some('#') if chars.next().is_none() => 1,
        Some('b') if chars.next().is_none() => -1,
        _ => return None,
    };
    let idx = ((base + accidental) % 12 + 12) % 12;
    Some((idx as u8, minor))
}

fn note_name(idx: u8, use_flats: bool) -> &'static str {
    match (idx % 12, use_flats) {
        (0, _) => "C",
        (1, true) => "Db",
        (1, false) => "C#",
        (2, _) => "D",
        (3, true) => "Eb",
        (3, false) => "D#",
        (4, _) => "E",
        (5, _) => "F",
        (6, true) => "Gb",
        (6, false) => "F#",
        (7, _) => "G",
        (8, true) => "Ab",
        (8, false) => "G#",
        (9, _) => "A",
        (10, true) => "Bb",
        (10, false) => "A#",
        (11, _) => "B",
        _ => "C",
    }
}

/// `encoding_rs` follows the WHATWG Encoding Standard, where TIS-620 is
/// unified into `WINDOWS_874` (a strict superset), so one decode covers both
/// required Thai legacy encodings.
///
/// Byte-validity alone cannot choose between UTF-8 and Windows-874/TIS-620: a
/// short TIS-620 byte pair can coincidentally also be a valid (but wrong)
/// UTF-8 sequence - for example "สด" is the TIS-620 pair `CA B4`, which UTF-8
/// also accepts as the single codepoint U+02B4. So a file is only treated as
/// UTF-8 if decoding it that way is both valid AND produces at least one
/// Thai-block codepoint (U+0E00..=U+0E7F) somewhere - genuine UTF-8-encoded
/// Thai text always uses 3-byte sequences that land in that block, whereas a
/// TIS-620 file misread as UTF-8 never does (its bytes are single Thai
/// characters, which only ever coincide with UTF-8's 1- or 2-byte forms). A
/// file with no non-ASCII bytes at all (plain English metadata) is UTF-8
/// trivially, since ASCII is a subset of both candidate encodings.
fn detect_encoding(raw_texts: &[&[u8]]) -> &'static encoding_rs::Encoding {
    if raw_texts.iter().all(|bytes| bytes.is_ascii()) {
        return encoding_rs::UTF_8;
    }

    let decoded: Option<Vec<&str>> = raw_texts
        .iter()
        .map(|bytes| std::str::from_utf8(bytes).ok())
        .collect();
    let all_valid_utf8_with_a_thai_codepoint = decoded.is_some_and(|texts| {
        texts
            .iter()
            .any(|text| text.chars().any(|ch| ('\u{0E00}'..='\u{0E7F}').contains(&ch)))
    });

    if all_valid_utf8_with_a_thai_codepoint {
        encoding_rs::UTF_8
    } else {
        WINDOWS_874
    }
}

/// Lyrics are cosmetic, not safety- or security-critical, so a malformed or
/// unexpectedly-encoded byte string never fails the whole song: it is decoded
/// lossily (replacement characters) rather than rejected. One bad copyright
/// string must not make an otherwise-playable song unloadable.
fn collect_lyrics(smf: &Smf<'_>) -> Vec<LyricEvent> {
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
                bytes,
                is_lyric,
            });
        }
    }

    let all_bytes: Vec<&[u8]> = raw_lyrics.iter().map(|event| event.bytes).collect();
    let encoding = detect_encoding(&all_bytes);

    raw_lyrics.sort_by_key(|event| event.tick);
    let mut lyric_ticks: Vec<u32> = raw_lyrics
        .iter()
        .filter(|event| event.is_lyric)
        .map(|event| event.tick)
        .collect();
    lyric_ticks.dedup();

    raw_lyrics
        .into_iter()
        .filter(|event| event.is_lyric || lyric_ticks.binary_search(&event.tick).is_err())
        .map(|event| LyricEvent {
            tick: event.tick,
            text: encoding.decode(event.bytes).0.into_owned(),
        })
        .collect()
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

/// Removes the playable events for the given MIDI `channels`.
///
/// Strips `NoteOn`, `NoteOff`, `PolyAftertouch` (`Aftertouch`), and
/// `ControlChange` (`Controller`) events on each listed channel from every
/// track, while keeping all Meta/Tempo events and every event on other
/// channels. The removed event's delta is carried onto the next surviving
/// event so absolute timing does not shift.
///
/// Channel 9 is the guide/melody track in this library's NCN files, but this
/// function does not special-case it: it mutes exactly the channels the caller
/// passes. This is a pre-play transform; mute cannot be toggled mid-song.
pub fn mute_channels(song: &mut Song, channels: &[u8]) {
    if channels.is_empty() {
        return;
    }

    for track in &mut song.smf.tracks {
        let mut carry = 0_u32;
        track.retain_mut(|event| {
            let muted = match &event.kind {
                TrackEventKind::Midi { channel, message } => {
                    channels.contains(&channel.as_int())
                        && matches!(
                            message,
                            MidiMessage::NoteOn { .. }
                                | MidiMessage::NoteOff { .. }
                                | MidiMessage::Aftertouch { .. }
                                | MidiMessage::Controller { .. }
                        )
                }
                _ => false,
            };
            if muted {
                carry = carry.saturating_add(event.delta.as_int());
                false
            } else {
                if carry != 0 {
                    let delta = event.delta.as_int().saturating_add(carry).min(0x0FFF_FFFF);
                    event.delta = u28::new(delta);
                    carry = 0;
                }
                true
            }
        });
    }
}

/// Summarizes the MIDI channels before any playback mute filtering.
///
/// `is_likely_melody` flags the melodic channel with the lowest average number
/// of active notes sampled at each note-on. This intentionally simple heuristic
/// tends to prefer monophonic melody lines and does not inspect GM instruments;
/// MIDI channel 9 is drums and is never selected.
pub fn channel_summary(song: &Song) -> Vec<ChannelInfo> {
    struct NoteEvent {
        tick: u32,
        channel: u8,
        starts_note: bool,
    }

    let mut seen = [false; 16];
    let mut note_counts = [0_u32; 16];
    let mut programs = [None; 16];
    let mut note_events = Vec::new();

    for track in &song.smf.tracks {
        let mut tick = 0_u32;
        for event in track {
            tick = tick.saturating_add(event.delta.as_int());
            let TrackEventKind::Midi { channel, message } = event.kind else {
                continue;
            };
            let channel = channel.as_int();
            let index = usize::from(channel);
            match message {
                MidiMessage::ProgramChange { program } => {
                    seen[index] = true;
                    programs[index] = Some(program.as_int());
                }
                MidiMessage::NoteOn { vel, .. } if vel.as_int() > 0 => {
                    seen[index] = true;
                    note_counts[index] = note_counts[index].saturating_add(1);
                    note_events.push(NoteEvent {
                        tick,
                        channel,
                        starts_note: true,
                    });
                }
                MidiMessage::NoteOn { vel, .. } if vel.as_int() == 0 => {
                    note_events.push(NoteEvent {
                        tick,
                        channel,
                        starts_note: false,
                    });
                }
                MidiMessage::NoteOff { .. } => {
                    note_events.push(NoteEvent {
                        tick,
                        channel,
                        starts_note: false,
                    });
                }
                _ => {}
            }
        }
    }

    note_events.sort_by_key(|event| event.tick);
    let mut active_notes = [0_u32; 16];
    let mut overlap_totals = [0_u64; 16];
    let mut overlap_samples = [0_u32; 16];
    for event in note_events {
        let index = usize::from(event.channel);
        if event.starts_note {
            active_notes[index] = active_notes[index].saturating_add(1);
            overlap_totals[index] = overlap_totals[index].saturating_add(u64::from(active_notes[index]));
            overlap_samples[index] = overlap_samples[index].saturating_add(1);
        } else {
            active_notes[index] = active_notes[index].saturating_sub(1);
        }
    }

    let likely_melody = (0..16)
        .filter(|&channel| channel != 9 && seen[channel] && note_counts[channel] > 0)
        .min_by(|&left, &right| {
            let left_average = overlap_totals[left] * u64::from(overlap_samples[right]);
            let right_average = overlap_totals[right] * u64::from(overlap_samples[left]);
            left_average.cmp(&right_average).then(left.cmp(&right))
        });

    (0..16)
        .filter(|&channel| seen[channel])
        .map(|channel| ChannelInfo {
            channel: channel as u8,
            note_count: note_counts[channel],
            program: programs[channel],
            is_likely_melody: likely_melody == Some(channel),
        })
        .collect()
}

/// Returns the absolute tick of the first sounding MIDI note.
pub fn first_note_tick(song: &Song) -> Option<u32> {
    note_bounds(song).map(|(first, _)| first)
}

/// Returns the absolute tick at which the last MIDI note ends.
pub fn last_note_end_tick(song: &Song) -> Option<u32> {
    note_bounds(song).map(|(_, last)| last)
}

fn note_bounds(song: &Song) -> Option<(u32, u32)> {
    let mut first = None;
    let mut last_start = None;
    let mut last_end = None;

    for track in &song.smf.tracks {
        let mut tick = 0_u32;
        for event in track {
            tick = tick.saturating_add(event.delta.as_int());
            let TrackEventKind::Midi { message, .. } = event.kind else {
                continue;
            };
            match message {
                MidiMessage::NoteOn { vel, .. } if vel.as_int() != 0 => {
                    first = Some(first.map_or(tick, |value: u32| value.min(tick)));
                    last_start = Some(last_start.map_or(tick, |value: u32| value.max(tick)));
                }
                MidiMessage::NoteOff { .. } => {
                    last_end = Some(last_end.map_or(tick, |value: u32| value.max(tick)));
                }
                MidiMessage::NoteOn { vel, .. } if vel.as_int() == 0 => {
                    last_end = Some(last_end.map_or(tick, |value: u32| value.max(tick)));
                }
                _ => {}
            }
        }
    }

    first.map(|first| (first, last_end.or(last_start).unwrap_or(first)))
}

/// The MIDI-standard default of 120 BPM (500,000 microseconds per quarter
/// note), used when a file has no explicit tempo event at all. Without this,
/// a file with no tempo event would silently ignore `tempoAdj` entirely,
/// since there would be nothing to scale.
const DEFAULT_TEMPO_US_PER_QUARTER: u32 = 500_000;

/// Scales SMF tempo meta events. A factor above one makes playback faster.
///
/// The public request protocol permits only `0.5..=2.0`; non-finite factors
/// are ignored and finite out-of-range values are clamped to that range. If
/// `song` has no tempo event at all, a MIDI-default tempo event is inserted
/// at the start of its first track before scaling, so `tempoAdj` is never
/// silently a no-op.
pub fn scale_tempo(song: &mut Song, factor: f64) {
    if !factor.is_finite() {
        return;
    }
    let factor = factor.clamp(0.5, 2.0);

    let has_tempo_event = song.smf.tracks.iter().any(|track| {
        track
            .iter()
            .any(|event| matches!(event.kind, TrackEventKind::Meta(MetaMessage::Tempo(_))))
    });
    if !has_tempo_event {
        if let Some(first_track) = song.smf.tracks.first_mut() {
            first_track.insert(
                0,
                midly::TrackEvent {
                    delta: midly::num::u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::Tempo(u24::new(
                        DEFAULT_TEMPO_US_PER_QUARTER,
                    ))),
                },
            );
        }
    }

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

    fn channel_summary_fixture() -> Vec<u8> {
        let smf = Smf {
            header: Header::new(Format::Parallel, Timing::Metrical(u15::new(480))),
            tracks: vec![
                vec![
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(2),
                            message: MidiMessage::ProgramChange {
                                program: u7::new(41),
                            },
                        },
                    },
                    TrackEvent {
                        delta: u28::new(0),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(2),
                            message: MidiMessage::NoteOn {
                                key: u7::new(64),
                                vel: u7::new(100),
                            },
                        },
                    },
                    TrackEvent {
                        delta: u28::new(120),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(2),
                            message: MidiMessage::NoteOff {
                                key: u7::new(64),
                                vel: u7::new(0),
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
                        kind: TrackEventKind::Midi {
                            channel: u4::new(9),
                            message: MidiMessage::NoteOn {
                                key: u7::new(36),
                                vel: u7::new(100),
                            },
                        },
                    },
                    TrackEvent {
                        delta: u28::new(120),
                        kind: TrackEventKind::Midi {
                            channel: u4::new(9),
                            message: MidiMessage::NoteOff {
                                key: u7::new(36),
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
    fn channel_summary_identifies_melodic_channel_and_excludes_drums() {
        let song = load(&channel_summary_fixture()).expect("fixture loads");

        let summary = channel_summary(&song);
        let melodic = summary.iter().find(|info| info.channel == 2).expect("melodic channel");
        let drums = summary.iter().find(|info| info.channel == 9).expect("drum channel");

        assert_eq!(melodic.note_count, 1);
        assert_eq!(melodic.program, Some(41));
        assert!(melodic.is_likely_melody);
        assert!(!drums.is_likely_melody);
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
    fn transposed_key_name_transposes_major_and_minor() {
        assert_eq!(transposed_key_name("Eb", 2), "F");
        assert_eq!(transposed_key_name("Gm", -3), "Em");
    }

    #[test]
    fn transposed_key_name_falls_back_for_unparseable_input() {
        assert_eq!(transposed_key_name("???", 2), "??? (+2)");
        assert_eq!(transposed_key_name("N/A", -1), "N/A (-1)");
    }

    #[test]
    fn scale_tempo_makes_a_factor_of_two_twice_as_fast() {
        let mut song = load(&fixture()).expect("fixture loads");
        scale_tempo(&mut song, 2.0);

        assert_eq!(tempos(&song), vec![250_000]);
    }

    #[test]
    fn scale_tempo_inserts_a_default_tempo_event_when_none_exists() {
        let smf = Smf {
            header: Header::new(Format::SingleTrack, Timing::Metrical(u15::new(480))),
            tracks: vec![vec![TrackEvent {
                delta: u28::new(0),
                kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
            }]],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");
        let mut song = load(&bytes).expect("fixture loads");

        scale_tempo(&mut song, 2.0);

        assert_eq!(tempos(&song), vec![250_000]);
    }

    fn channel_event_count(song: &Song, channel: u8) -> usize {
        song.smf
            .tracks
            .iter()
            .flat_map(|track| track.iter())
            .filter(|event| {
                matches!(
                    &event.kind,
                    TrackEventKind::Midi { channel: ch, .. } if ch.as_int() == channel
                )
            })
            .count()
    }

    fn meta_event_count(song: &Song) -> usize {
        song.smf
            .tracks
            .iter()
            .flat_map(|track| track.iter())
            .filter(|event| matches!(event.kind, TrackEventKind::Meta(_)))
            .count()
    }

    #[test]
    fn mute_channels_removes_only_the_listed_channels_events() {
        let mut song = load(&fixture()).expect("fixture loads");

        let channel_0_before = channel_event_count(&song, 0);
        let meta_before = meta_event_count(&song);
        assert_eq!(channel_event_count(&song, 9), 2);

        mute_channels(&mut song, &[9]);

        assert_eq!(channel_event_count(&song, 9), 0);
        assert_eq!(channel_event_count(&song, 0), channel_0_before);
        assert_eq!(meta_event_count(&song), meta_before);
        assert_eq!(
            note_on_keys(&song)
                .into_iter()
                .filter(|(channel, _)| *channel == 0)
                .collect::<Vec<_>>(),
            vec![(0, 60), (0, 124), (0, 3)]
        );
    }

    #[test]
    fn load_decodes_a_file_as_one_consistent_encoding_not_per_event() {
        // "สด" in TIS-620/Windows-874 is the byte pair CA B4. That pair also
        // happens to be a valid (but wrong) 2-byte UTF-8 sequence for U+02B4,
        // so a per-event "try UTF-8 first" decode would silently corrupt this
        // syllable even though the rest of the file is Windows-874. Deciding
        // the encoding once for the whole file, from every lyric/text byte
        // string together, avoids that: the "fallback" event's bytes below
        // are invalid UTF-8, so the whole file - "สด" included - is decoded
        // as Windows-874.
        const THAI_SOD_TIS_620: &[u8] = b"\xCA\xB4";
        let smf = Smf {
            header: Header::new(Format::SingleTrack, Timing::Metrical(u15::new(480))),
            tracks: vec![vec![
                TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::Text(b"fallback")),
                },
                TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::Lyric(THAI_SOD_TIS_620)),
                },
                TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
                },
            ]],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");

        let song = load(&bytes).expect("fixture loads");

        assert_eq!(song.lyrics, vec![LyricEvent { tick: 0, text: "สด".to_owned() }]);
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
