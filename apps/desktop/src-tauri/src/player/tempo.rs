//! Tempo map and lyric timing.

use kuma_midi::{NcnSong, Song};
use midly::{MetaMessage, Timing, TrackEventKind};
use serde::Serialize;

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
    pub(crate) title: String,
    pub(crate) artist: String,
    pub(crate) key: String,
    pub(crate) duration: f64,
    pub(crate) lines: Vec<Line>,
    pub(crate) pitch: i32,
    pub(crate) pitch_applied: bool,
    /// Beats per minute where the first note starts, at the file's own tempo.
    pub(crate) bpm: f64,
    /// Playback speed the song starts at, 1.0 for the file's own tempo.
    pub(crate) speed: f64,
}

/// Maps SMF ticks to seconds using every tempo event in the file.
pub(crate) struct TempoMap {
    ticks_per_quarter: f64,
    // (tick, microseconds per quarter), sorted by tick.
    changes: Vec<(u32, u32)>,
}

impl TempoMap {
    pub(crate) fn new(song: &Song) -> Result<Self, String> {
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

    /// Beats per minute in effect at `target`.
    pub(crate) fn bpm_at(&self, target: u32) -> f64 {
        let tempo = self
            .changes
            .iter()
            .take_while(|change| change.0 <= target)
            .last()
            .map_or(500_000, |change| change.1);
        60_000_000.0 / f64::from(tempo.max(1))
    }

    pub(crate) fn seconds(&self, target: u32) -> f64 {
        let (mut at, mut tempo, mut micros) = (0_u32, 500_000_u32, 0.0_f64);
        for &(tick, next) in self.changes.iter().take_while(|c| c.0 < target) {
            micros += f64::from(tick - at) * f64::from(tempo) / self.ticks_per_quarter;
            (at, tempo) = (tick, next);
        }
        micros += f64::from(target - at) * f64::from(tempo) / self.ticks_per_quarter;
        micros / 1_000_000.0
    }
}

pub(crate) fn now_playing(
    ncn: &NcnSong,
    pitch: i32,
    pitch_applied: bool,
    speed: f64,
) -> Result<NowPlaying, String> {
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
        key: kuma_midi::transposed_key_name(&ncn.key, pitch),
        duration: tempo.seconds(end_tick),
        lines,
        pitch,
        pitch_applied,
        bpm: tempo.bpm_at(kuma_midi::first_note_tick(&ncn.song).unwrap_or(0)),
        speed,
    })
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

    #[test]
    fn bpm_is_the_tempo_in_effect_at_a_tick() {
        let map = TempoMap {
            ticks_per_quarter: 100.0,
            changes: vec![(100, 400_000)],
        };

        assert_eq!(map.bpm_at(0), 120.0);
        assert_eq!(map.bpm_at(100), 150.0);
        assert_eq!(map.bpm_at(500), 150.0);
    }

}
