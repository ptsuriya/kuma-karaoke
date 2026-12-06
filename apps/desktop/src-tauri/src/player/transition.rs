//! Transition policy and timing calculations.

use kuma_midi::{NcnSong, Song, first_note_tick, last_note_end_tick};
use serde::Serialize;

use super::tempo::{NowPlaying, TempoMap};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum TransitionMode {
    Off,
    Gapless,
    SmartNonstop,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct TransitionSettings {
    pub(crate) mode: TransitionMode,
    pub(crate) crossfade_s: f64,
}

impl Default for TransitionSettings {
    fn default() -> Self {
        Self {
            mode: TransitionMode::SmartNonstop,
            crossfade_s: 4.0,
        }
    }
}

impl TransitionMode {
    pub(crate) fn parse(value: &str) -> Result<Self, String> {
        match value {
            "Off" => Ok(Self::Off),
            "Gapless" => Ok(Self::Gapless),
            "SmartNonstop" => Ok(Self::SmartNonstop),
            _ => Err("mode must be Off, Gapless, or SmartNonstop".to_owned()),
        }
    }
}

impl TransitionSettings {
    pub(crate) fn new(mode: &str, crossfade_s: f64) -> Result<Self, String> {
        Ok(Self {
            mode: TransitionMode::parse(mode)?,
            crossfade_s: if crossfade_s.is_finite() {
                crossfade_s.clamp(0.0, 10.0)
            } else {
                0.0
            },
        })
    }
}

/// The response returned to the UI and retained for a later deck-switched event.
#[derive(Serialize)]
pub(crate) struct PlaybackNowPlaying {
    #[serde(flatten)]
    pub(crate) now_playing: NowPlaying,
    pub(crate) generation: u64,
    pub(crate) start_offset: f64,
    pub(crate) transition_point: f64,
}

pub(crate) fn transition_point_for_song(
    song: &Song,
    final_timed_line_end_s: f64,
    crossfade_s: f64,
) -> f64 {
    let tempo = TempoMap::new(song).expect("validated MIDI timing");
    let last_note_end_s = last_note_end_tick(song)
        .map(|tick| tempo.seconds(tick))
        .unwrap_or(0.0);
    transition_point(final_timed_line_end_s, last_note_end_s, crossfade_s)
}

pub(crate) fn transition_point(
    final_timed_line_end_s: f64,
    last_note_end_s: f64,
    crossfade_s: f64,
) -> f64 {
    final_timed_line_end_s.max((last_note_end_s - crossfade_s).max(0.0))
}

pub(crate) fn smart_nonstop_start_offset(first_note_s: f64) -> f64 {
    (first_note_s - 0.5).clamp(0.0, 15.0)
}

pub(crate) fn smart_nonstop_crossfade_due(elapsed_s: f64, transition_point_s: f64) -> bool {
    elapsed_s >= transition_point_s
}

pub(crate) fn song_timing(
    ncn: &NcnSong,
    settings: TransitionSettings,
) -> Result<(f64, f64), String> {
    let tempo = TempoMap::new(&ncn.song)?;
    let final_line_end_s = ncn
        .lines
        .last()
        .map(|line| tempo.seconds(line.end_tick))
        .unwrap_or(0.0);
    let transition = transition_point_for_song(&ncn.song, final_line_end_s, settings.crossfade_s);
    let start_offset = if settings.mode == TransitionMode::SmartNonstop {
        first_note_tick(&ncn.song)
            .map(|tick| smart_nonstop_start_offset(tempo.seconds(tick)))
            .unwrap_or(0.0)
    } else {
        0.0
    };
    Ok((start_offset, transition))
}

#[cfg(test)]
mod tests {
    use super::*;
    use midly::{
        Format, Header, MetaMessage, MidiMessage, Smf, Timing, TrackEvent, TrackEventKind,
        num::{u4, u7, u15, u24, u28},
    };

    fn synthetic_song() -> Song {
        let smf = Smf {
            header: Header::new(Format::SingleTrack, Timing::Metrical(u15::new(480))),
            tracks: vec![vec![
                TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::Tempo(u24::new(500_000))),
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
                    delta: u28::new(960),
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
        let mut original = Vec::new();
        smf.write_std(&mut original).unwrap();
        Song {
            smf: smf.make_static(),
            lyrics: Vec::new(),
            original,
        }
    }

    #[test]
    fn transition_point_never_precedes_final_timed_lyric() {
        let song = synthetic_song();
        let point = transition_point_for_song(&song, 2.0, 4.0);

        assert_eq!(point, 2.0);
    }

    #[test]
    fn smart_nonstop_crossfade_starts_at_the_scheduled_point() {
        let point = transition_point(1.0, 8.0, 2.0);

        assert!(!smart_nonstop_crossfade_due(point - 0.001, point));
        assert!(smart_nonstop_crossfade_due(point, point));
        assert_eq!(smart_nonstop_start_offset(20.0), 15.0);
        assert_eq!(smart_nonstop_start_offset(0.25), 0.0);
    }
}
