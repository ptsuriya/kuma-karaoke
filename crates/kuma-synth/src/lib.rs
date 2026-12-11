//! SoundFont-backed MIDI rendering for KUMA.

use std::{
    error::Error,
    fmt,
    sync::{
        atomic::{AtomicI16, AtomicI8, AtomicU16, AtomicU64, AtomicU8, Ordering},
        Arc,
    },
};

use kuma_audio::Source;
use midly::{MetaMessage, MidiMessage, Timing, TrackEventKind};
use rustysynth::{MidiFile, MidiFileSequencer, Synthesizer, SynthesizerSettings};

const DRUM_CHANNEL: u8 = 9;
/// MIDI controllers for the reverb and chorus send of a channel.
const CC_REVERB: u8 = 91;
const CC_CHORUS: u8 = 93;
/// What a channel sends before the song says otherwise (rustysynth's reset).
const DEFAULT_REVERB_SEND: u8 = 40;
const DEFAULT_CHORUS_SEND: u8 = 0;
/// Largest reverb / chorus amount, in percent of what the song asks for.
pub const MAX_FX_PERCENT: u8 = 200;

/// The drum kits (bank 128 presets) a SoundFont offers, as `(program, name)`,
/// sorted by program.
pub fn drum_kits(sound_font: &SoundFont) -> Vec<(u8, String)> {
    let mut kits: Vec<(u8, String)> = sound_font
        .get_presets()
        .iter()
        .filter(|preset| preset.get_bank_number() == 128)
        .filter_map(|preset| {
            let program = u8::try_from(preset.get_patch_number()).ok()?;
            (program < 128).then(|| (program, preset.get_name().trim().to_owned()))
        })
        .collect();
    kits.sort_by_key(|(program, _)| *program);
    kits.dedup_by_key(|(program, _)| *program);
    kits
}

/// Errors raised while preparing a SoundFont-backed MIDI source.
#[derive(Debug)]
pub enum SynthError {
    /// RustySynth rejected the supplied SoundFont bytes.
    SoundFont(String),
    /// The song uses a MIDI timing this renderer cannot schedule.
    MidiFile(String),
    /// The renderer could not be created with the requested settings.
    Construction(String),
}

impl fmt::Display for SynthError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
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

/// Slowest playback speed, as a fraction of the file's own tempo.
pub const MIN_SPEED: f64 = 0.7;
/// Fastest playback speed, as a fraction of the file's own tempo.
pub const MAX_SPEED: f64 = 1.3;

/// Channel mute, key and speed, changeable from any thread while a song plays,
/// and the song time the renderer has reached.
///
/// The audio callback only loads and stores these atomics.
#[derive(Debug)]
pub struct LiveControls {
    muted: AtomicU16,
    semitones: AtomicI8,
    /// `f64` bits; 1.0 is the file's own tempo.
    speed: AtomicU64,
    /// `f64` bits: seconds of the song, on the file's tempo map, rendered so far.
    song_seconds: AtomicU64,
    /// Reverb and chorus as a percent of what the song sends (100 = as written).
    reverb: AtomicU8,
    chorus: AtomicU8,
    /// Drum-kit program for channel 10, or -1 for the song's own.
    drum_kit: AtomicI16,
}

impl Default for LiveControls {
    fn default() -> Self {
        Self {
            muted: AtomicU16::new(0),
            semitones: AtomicI8::new(0),
            speed: AtomicU64::new(1.0_f64.to_bits()),
            song_seconds: AtomicU64::new(0.0_f64.to_bits()),
            reverb: AtomicU8::new(100),
            chorus: AtomicU8::new(100),
            drum_kit: AtomicI16::new(-1),
        }
    }
}

impl LiveControls {
    /// Sets the key offset (clamped to `-12..=12`) and the muted channels.
    pub fn set(&self, semitones: i32, muted_channels: &[u8]) {
        let mask = muted_channels
            .iter()
            .filter(|channel| **channel < 16)
            .fold(0_u16, |mask, channel| mask | (1 << channel));
        self.muted.store(mask, Ordering::Relaxed);
        self.semitones
            .store(semitones.clamp(-12, 12) as i8, Ordering::Relaxed);
    }

    /// Sets the reverb and chorus amounts (percent of what the song sends,
    /// clamped to [`MAX_FX_PERCENT`]) and the drum kit (`None` for the song's).
    pub fn set_fx(&self, reverb_percent: u8, chorus_percent: u8, drum_kit: Option<u8>) {
        self.reverb
            .store(reverb_percent.min(MAX_FX_PERCENT), Ordering::Relaxed);
        self.chorus
            .store(chorus_percent.min(MAX_FX_PERCENT), Ordering::Relaxed);
        let kit = drum_kit.filter(|kit| *kit < 128).map_or(-1, i16::from);
        self.drum_kit.store(kit, Ordering::Relaxed);
    }

    /// Sets the playback speed, clamped to [`MIN_SPEED`]`..=`[`MAX_SPEED`].
    /// Notes come sooner or later; their pitch does not change.
    pub fn set_speed(&self, speed: f64) {
        let speed = if speed.is_finite() {
            speed.clamp(MIN_SPEED, MAX_SPEED)
        } else {
            1.0
        };
        self.speed.store(speed.to_bits(), Ordering::Relaxed);
    }

    /// The playback speed, 1.0 for the file's own tempo.
    pub fn speed(&self) -> f64 {
        f64::from_bits(self.speed.load(Ordering::Relaxed))
    }

    /// How far into the song the renderer is, in seconds of the file's own
    /// tempo map (the time lyrics are written in), whatever the speed.
    pub fn song_seconds(&self) -> f64 {
        f64::from_bits(self.song_seconds.load(Ordering::Relaxed))
    }

    /// Records the song time reached. Called by the renderer once per render;
    /// public so other sources can drive the same clock.
    pub fn publish_song_seconds(&self, seconds: f64) {
        self.song_seconds.store(seconds.to_bits(), Ordering::Relaxed);
    }
}

/// One channel message and its time from the start of the song. `command` 0
/// marks the end of the longest track and plays nothing.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Event {
    seconds: f64,
    channel: u8,
    command: u8,
    data1: u8,
    data2: u8,
}

/// What to send to the synthesizer for `event`, or `None` to drop it.
///
/// Only new notes are muted: controllers and program changes still apply, so a
/// channel comes back with the right instrument and volume.
fn filtered(event: Event, muted: u16, semitones: i8) -> Option<Event> {
    let starts_note = event.command == 0x90 && event.data2 > 0;
    if event.command == 0 || (starts_note && muted & (1 << event.channel) != 0) {
        return None;
    }
    let mut event = event;
    if event.channel != DRUM_CHANNEL && matches!(event.command, 0x80 | 0x90 | 0xA0) {
        event.data1 = (i16::from(event.data1) + i16::from(semitones)).clamp(0, 127) as u8;
    }
    Some(event)
}

/// Reverb, chorus and drum-kit state of one song: what the song asked for
/// and what the listener set on top.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Fx {
    reverb_percent: u8,
    chorus_percent: u8,
    /// -1 for the song's own kit.
    drum_kit: i16,
    song_reverb: [u8; 16],
    song_chorus: [u8; 16],
    song_drum_program: u8,
}

impl Default for Fx {
    fn default() -> Self {
        Self {
            reverb_percent: 100,
            chorus_percent: 100,
            drum_kit: -1,
            song_reverb: [DEFAULT_REVERB_SEND; 16],
            song_chorus: [DEFAULT_CHORUS_SEND; 16],
            song_drum_program: 0,
        }
    }
}

fn scaled(value: u8, percent: u8) -> u8 {
    (u16::from(value) * u16::from(percent) / 100).min(127) as u8
}

impl Fx {
    /// Records what the song sends and rewrites it with the listener's settings.
    fn apply(&mut self, mut event: Event) -> Event {
        let channel = usize::from(event.channel & 0x0F);
        match event.command {
            0xB0 if event.data1 == CC_REVERB => {
                self.song_reverb[channel] = event.data2;
                event.data2 = scaled(event.data2, self.reverb_percent);
            }
            0xB0 if event.data1 == CC_CHORUS => {
                self.song_chorus[channel] = event.data2;
                event.data2 = scaled(event.data2, self.chorus_percent);
            }
            0xC0 if event.channel == DRUM_CHANNEL => {
                self.song_drum_program = event.data1;
                if let Ok(kit) = u8::try_from(self.drum_kit) {
                    event.data1 = kit;
                }
            }
            _ => {}
        }
        event
    }

    /// The messages that bring every channel to new settings, without allocating.
    fn changes(&mut self, reverb: u8, chorus: u8, kit: i16, mut send: impl FnMut(u8, u8, u8, u8)) {
        if reverb != self.reverb_percent {
            self.reverb_percent = reverb;
            for channel in 0..16_u8 {
                send(channel, 0xB0, CC_REVERB, scaled(self.song_reverb[usize::from(channel)], reverb));
            }
        }
        if chorus != self.chorus_percent {
            self.chorus_percent = chorus;
            for channel in 0..16_u8 {
                send(channel, 0xB0, CC_CHORUS, scaled(self.song_chorus[usize::from(channel)], chorus));
            }
        }
        if kit != self.drum_kit {
            self.drum_kit = kit;
            let program = u8::try_from(kit).unwrap_or(self.song_drum_program);
            send(DRUM_CHANNEL, 0xC0, program, 0);
        }
    }
}

/// Walks the event list one synthesizer block at a time, at a speed that may
/// change between blocks.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Cursor {
    /// Index of the first event not yet played.
    next: usize,
    /// Song time at the start of the next block.
    time: f64,
}

impl Cursor {
    /// Hands `play` every event due by the start of this block, then moves
    /// song time on by one block of `block_seconds` played at `speed`.
    fn block(&mut self, events: &[Event], block_seconds: f64, speed: f64, mut play: impl FnMut(Event)) {
        while let Some(event) = events.get(self.next).copied() {
            if event.seconds > self.time {
                break;
            }
            play(event);
            self.next += 1;
        }
        self.time += block_seconds * speed;
    }
}

/// Merges every track into one time-ordered list, applying tempo changes.
fn schedule(song: &kuma_midi::Song) -> Result<Vec<Event>, SynthError> {
    let Timing::Metrical(ticks_per_quarter) = song.smf.header.timing else {
        return Err(SynthError::MidiFile("SMPTE timing is not supported".into()));
    };
    let ticks_per_quarter = f64::from(ticks_per_quarter.as_int().max(1));

    let mut timeline = Vec::new();
    let mut end_tick = 0_u64;
    for track in &song.smf.tracks {
        let mut tick = 0_u64;
        for event in track {
            tick += u64::from(event.delta.as_int());
            timeline.push((tick, event.kind));
        }
        end_tick = end_tick.max(tick);
    }
    // Stable, so simultaneous events keep their track order.
    timeline.sort_by_key(|(tick, _)| *tick);

    // The same arithmetic, over the same events, as RustySynth's reader, so an
    // event on a render block boundary lands in the same block.
    let mut events = Vec::new();
    let (mut last_tick, mut seconds, mut bpm) = (0_u64, 0.0_f64, 120.0_f64);
    for (tick, kind) in timeline {
        if !matches!(
            kind,
            TrackEventKind::Midi { .. }
                | TrackEventKind::Meta(MetaMessage::Tempo(_) | MetaMessage::EndOfTrack)
        ) {
            continue;
        }
        seconds += 60.0 / (ticks_per_quarter * bpm) * (tick - last_tick) as f64;
        last_tick = tick;
        let at = seconds;
        match kind {
            TrackEventKind::Meta(MetaMessage::Tempo(tempo)) => {
                bpm = 60_000_000.0 / f64::from(tempo.as_int());
            }
            TrackEventKind::Midi { channel, message } => {
                let (command, data1, data2) = match message {
                    MidiMessage::NoteOff { key, vel } => (0x80, key.as_int(), vel.as_int()),
                    MidiMessage::NoteOn { key, vel } => (0x90, key.as_int(), vel.as_int()),
                    MidiMessage::Aftertouch { key, vel } => (0xA0, key.as_int(), vel.as_int()),
                    MidiMessage::Controller { controller, value } => {
                        (0xB0, controller.as_int(), value.as_int())
                    }
                    MidiMessage::ProgramChange { program } => (0xC0, program.as_int(), 0),
                    MidiMessage::ChannelAftertouch { vel } => (0xD0, vel.as_int(), 0),
                    MidiMessage::PitchBend { bend } => {
                        let value = bend.0.as_int();
                        (0xE0, (value & 0x7F) as u8, (value >> 7) as u8)
                    }
                };
                events.push(Event {
                    seconds: at,
                    channel: channel.as_int(),
                    command,
                    data1,
                    data2,
                });
            }
            _ => {}
        }
    }
    events.push(Event {
        seconds: seconds + 60.0 / (ticks_per_quarter * bpm) * (end_tick - last_tick) as f64,
        channel: 0,
        command: 0,
        data1: 0,
        data2: 0,
    });
    Ok(events)
}

/// The original bytes of a file that `midly` cannot rewrite faithfully.
///
/// About 0.8% of the real library is damaged in a way `midly` and RustySynth
/// read differently; `midly` loses part of the song on some of them. When
/// RustySynth rejects `midly`'s rewrite, its own reader plays the untouched
/// file, without mute or key changes.
fn damaged_original(song: &kuma_midi::Song) -> Option<MidiFile> {
    let mut rewritten = Vec::new();
    let readable = song.smf.write_std(&mut rewritten).is_ok()
        && MidiFile::new(&mut rewritten.as_slice()).is_ok();
    if readable {
        return None;
    }
    MidiFile::new(&mut song.original.as_slice()).ok()
}

enum Voice {
    /// Our scheduler drives the synthesizer, so mute and key are live.
    Live(Synthesizer),
    /// See [`damaged_original`].
    Original(MidiFileSequencer),
}

/// A prepared, stereo SoundFont renderer for a karaoke MIDI song.
///
/// All buffers are allocated in [`SoundFontSynth::new`], never in
/// [`Source::render`].
pub struct SoundFontSynth {
    voice: Voice,
    events: Vec<Event>,
    cursor: Cursor,
    /// Speed of the block being rendered.
    speed: f64,
    block_wrote: usize,
    controls: Arc<LiveControls>,
    muted: u16,
    semitones: i8,
    fx: Fx,
    left: Vec<f32>,
    right: Vec<f32>,
    max_block_frames: usize,
}

impl SoundFontSynth {
    /// Prepares a SoundFont synthesizer for `song`.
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
        let sample_rate = i32::try_from(sample_rate)
            .map_err(|_| SynthError::Construction("sample rate exceeds i32::MAX".to_owned()))?;
        if sample_rate <= 0 {
            return Err(SynthError::Construction(
                "sample rate must be greater than zero".to_owned(),
            ));
        }

        let original = damaged_original(song);
        let events = match original {
            Some(_) => Vec::new(),
            None => schedule(song)?,
        };
        let settings = SynthesizerSettings::new(sample_rate);
        let synthesizer = Synthesizer::new(sound_font, &settings)
            .map_err(|error| SynthError::Construction(format!("{error:?}")))?;
        let block_wrote = synthesizer.get_block_size();
        let voice = match original {
            Some(file) => {
                let mut sequencer = MidiFileSequencer::new(synthesizer);
                sequencer.play(&Arc::new(file), false);
                Voice::Original(sequencer)
            }
            None => Voice::Live(synthesizer),
        };

        let max_block_frames = max_block_frames.max(1);
        Ok(Self {
            voice,
            events,
            cursor: Cursor::default(),
            speed: 1.0,
            block_wrote,
            controls: Arc::default(),
            muted: 0,
            semitones: 0,
            fx: Fx::default(),
            left: vec![0.0; max_block_frames],
            right: vec![0.0; max_block_frames],
            max_block_frames,
        })
    }

    /// The handle used to change mute, key and speed during playback, and to
    /// read the song time.
    pub fn controls(&self) -> Arc<LiveControls> {
        self.controls.clone()
    }

    /// Whether [`Self::controls`] affect this song.
    pub fn is_live(&self) -> bool {
        matches!(self.voice, Voice::Live(_))
    }

    /// Immediately stops this song and resets the synthesizer's controller
    /// state.
    pub fn all_notes_off(&mut self) {
        self.cursor.next = self.events.len();
        match &mut self.voice {
            Voice::Live(synthesizer) => synthesizer.reset(),
            Voice::Original(sequencer) => sequencer.stop(),
        }
    }

    fn render_chunk(&mut self, out: &mut [f32], frames: usize) {
        if self.is_finished() {
            out.fill(0.0);
            return;
        }

        let synthesizer = match &mut self.voice {
            Voice::Live(synthesizer) => synthesizer,
            Voice::Original(sequencer) => {
                let speed = self.controls.speed();
                if speed != sequencer.get_speed() {
                    sequencer.set_speed(speed);
                }
                sequencer.render(&mut self.left[..frames], &mut self.right[..frames]);
                self.controls.publish_song_seconds(sequencer.get_position());
                interleave(&self.left, &self.right, out);
                return;
            }
        };
        let block = synthesizer.get_block_size();
        let block_seconds = block as f64 / f64::from(synthesizer.get_sample_rate());
        let mut wrote = 0;
        while wrote < frames {
            if self.block_wrote == block {
                // Pick up new controls and release the voices they invalidate.
                let muted = self.controls.muted.load(Ordering::Relaxed);
                let semitones = self.controls.semitones.load(Ordering::Relaxed);
                for channel in 0..16_u8 {
                    let newly_muted = muted & !self.muted & (1 << channel) != 0;
                    // Held notes would otherwise miss their shifted note-off.
                    let rekeyed = semitones != self.semitones && channel != DRUM_CHANNEL;
                    if newly_muted || rekeyed {
                        synthesizer.note_off_all_channel(i32::from(channel), false);
                    }
                }
                self.muted = muted;
                self.semitones = semitones;
                self.speed = self.controls.speed();
                self.fx.changes(
                    self.controls.reverb.load(Ordering::Relaxed),
                    self.controls.chorus.load(Ordering::Relaxed),
                    self.controls.drum_kit.load(Ordering::Relaxed),
                    |channel, command, data1, data2| {
                        synthesizer.process_midi_message(
                            i32::from(channel),
                            i32::from(command),
                            i32::from(data1),
                            i32::from(data2),
                        );
                    },
                );

                let fx = &mut self.fx;
                self.cursor.block(&self.events, block_seconds, self.speed, |event| {
                    if let Some(event) = filtered(event, muted, semitones).map(|event| fx.apply(event)) {
                        synthesizer.process_midi_message(
                            i32::from(event.channel),
                            i32::from(event.command),
                            i32::from(event.data1),
                            i32::from(event.data2),
                        );
                    }
                });
                self.block_wrote = 0;
            }
            let count = (block - self.block_wrote).min(frames - wrote);
            synthesizer.render(
                &mut self.left[wrote..wrote + count],
                &mut self.right[wrote..wrote + count],
            );
            self.block_wrote += count;
            wrote += count;
        }
        // The cursor is at the end of the current block; step back over the
        // part of it not rendered yet.
        let unrendered = (block - self.block_wrote) as f64 * block_seconds / block as f64;
        self.controls
            .publish_song_seconds(self.cursor.time - unrendered * self.speed);
        interleave(&self.left, &self.right, out);
    }
}

fn interleave(left: &[f32], right: &[f32], out: &mut [f32]) {
    for (index, frame) in out.chunks_exact_mut(2).enumerate() {
        frame[0] = left[index];
        frame[1] = right[index];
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
        match &self.voice {
            Voice::Live(_) => self.cursor.next == self.events.len(),
            Voice::Original(sequencer) => sequencer.end_of_sequence(),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::{env, fs};

    use super::*;
    use kuma_midi::load;
    use midly::{
        num::{u15, u24, u28, u4, u7},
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

    fn event(channel: u8, command: u8, data1: u8, data2: u8) -> Event {
        Event {
            seconds: 0.0,
            channel,
            command,
            data1,
            data2,
        }
    }

    #[test]
    fn muting_drops_new_notes_but_keeps_releases_and_controllers() {
        let muted = 1 << 8;
        assert_eq!(filtered(event(8, 0x90, 60, 100), muted, 0), None);
        assert!(filtered(event(8, 0x80, 60, 0), muted, 0).is_some());
        assert!(filtered(event(8, 0xB0, 7, 90), muted, 0).is_some());
        assert!(filtered(event(7, 0x90, 60, 100), muted, 0).is_some());
    }

    #[test]
    fn reverb_and_chorus_sends_are_scaled_and_remembered() {
        let mut fx = Fx {
            reverb_percent: 150,
            chorus_percent: 0,
            ..Fx::default()
        };
        assert_eq!(fx.apply(event(2, 0xB0, CC_REVERB, 60)).data2, 90);
        assert_eq!(fx.apply(event(2, 0xB0, CC_CHORUS, 50)).data2, 0);
        assert_eq!(fx.apply(event(3, 0xB0, CC_REVERB, 120)).data2, 127);
        assert_eq!(fx.apply(event(2, 0xB0, 7, 90)).data2, 90, "volume untouched");
        assert_eq!(fx.song_reverb[2], 60);
        assert_eq!(fx.song_chorus[2], 50);
    }

    #[test]
    fn the_chosen_drum_kit_replaces_the_songs_and_falls_back_to_it() {
        let mut fx = Fx {
            drum_kit: 25,
            ..Fx::default()
        };
        assert_eq!(fx.apply(event(9, 0xC0, 0, 0)).data1, 25);
        assert_eq!(fx.apply(event(3, 0xC0, 5, 0)).data1, 5, "other channels keep their program");
        let mut sent = Vec::new();
        fx.changes(100, 100, -1, |channel, command, data1, _| sent.push((channel, command, data1)));
        assert_eq!(sent, vec![(9, 0xC0, 0)], "back to the song kit");
    }

    #[test]
    fn changing_an_amount_resends_every_channel_from_the_song_value() {
        let mut fx = Fx::default();
        fx.apply(event(4, 0xB0, CC_REVERB, 80));
        let mut sent = Vec::new();
        fx.changes(50, 100, -1, |channel, command, data1, data2| sent.push((channel, command, data1, data2)));
        assert_eq!(sent.len(), 16);
        assert!(sent.contains(&(4, 0xB0, CC_REVERB, 40)));
        assert!(sent.contains(&(0, 0xB0, CC_REVERB, DEFAULT_REVERB_SEND / 2)));
        let mut again = 0;
        fx.changes(50, 100, -1, |_, _, _, _| again += 1);
        assert_eq!(again, 0, "nothing to resend when nothing changed");
    }

    #[test]
    fn key_changes_shift_notes_but_not_drums_or_controllers() {
        let key = |e| filtered(e, 0, 3).expect("kept").data1;
        assert_eq!(key(event(0, 0x90, 60, 100)), 63);
        assert_eq!(key(event(0, 0x80, 60, 0)), 63);
        assert_eq!(key(event(0, 0x90, 126, 100)), 127);
        assert_eq!(key(event(9, 0x90, 36, 100)), 36);
        assert_eq!(key(event(0, 0xB0, 7, 90)), 7);
    }

    #[test]
    fn schedule_times_events_with_the_tempo_map() {
        let events = schedule(&load(&fixture()).expect("fixture loads")).expect("schedules");
        // 120 ticks of 480 per quarter at the default 120 bpm is 0.125 s.
        let times: Vec<_> = events.iter().map(|e| (e.command, e.seconds)).collect();
        assert_eq!(times, vec![(0x90, 0.0), (0x80, 0.125), (0, 0.125)]);
    }

    /// Eight quarter notes: four at 120 bpm, then four at 150 bpm.
    fn tempo_change_fixture() -> Vec<u8> {
        let note = |delta: u32, on: bool| TrackEvent {
            delta: u28::new(delta),
            kind: TrackEventKind::Midi {
                channel: u4::new(0),
                message: if on {
                    MidiMessage::NoteOn {
                        key: u7::new(60),
                        vel: u7::new(100),
                    }
                } else {
                    MidiMessage::NoteOff {
                        key: u7::new(60),
                        vel: u7::new(0),
                    }
                },
            },
        };
        let mut track = Vec::new();
        for index in 0..8 {
            if index == 4 {
                track.push(TrackEvent {
                    delta: u28::new(0),
                    kind: TrackEventKind::Meta(MetaMessage::Tempo(u24::new(400_000))),
                });
            }
            track.push(note(0, true));
            track.push(note(480, false));
        }
        track.push(TrackEvent {
            delta: u28::new(0),
            kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
        });
        let smf = Smf {
            header: Header::new(Format::SingleTrack, Timing::Metrical(u15::new(480))),
            tracks: vec![track],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).expect("fixture writes");
        bytes
    }

    /// The song time on the tempo map of each note-on: 0.5 s per quarter,
    /// then 0.4 s.
    const NOTE_TIMES: [f64; 8] = [0.0, 0.5, 1.0, 1.5, 2.0, 2.4, 2.8, 3.2];

    /// Plays the fixture through the cursor in 64-frame blocks at 48 kHz and
    /// returns, for every note-on, the wall-clock time it was played and the
    /// song time the cursor reported for that block.
    fn play_notes(speed: f64) -> Vec<(f64, f64)> {
        let events = schedule(&load(&tempo_change_fixture()).expect("loads")).expect("schedules");
        let block_seconds = 64.0 / 48_000.0;
        let mut cursor = Cursor::default();
        let mut played = Vec::new();
        let mut blocks = 0_u32;
        while cursor.next < events.len() {
            let wall = f64::from(blocks) * block_seconds;
            let song = cursor.time;
            cursor.block(&events, block_seconds, speed, |event| {
                if event.command == 0x90 {
                    played.push((wall, song));
                }
            });
            blocks += 1;
        }
        played
    }

    #[test]
    fn schedule_follows_a_tempo_change() {
        let events = schedule(&load(&tempo_change_fixture()).expect("loads")).expect("schedules");
        let notes: Vec<_> = events
            .iter()
            .filter(|e| e.command == 0x90)
            .map(|e| e.seconds)
            .collect();
        assert_eq!(notes.len(), NOTE_TIMES.len());
        for (got, want) in notes.iter().zip(NOTE_TIMES) {
            assert!((got - want).abs() < 1e-9, "{got} vs {want}");
        }
    }

    #[test]
    fn faster_speed_plays_every_note_proportionally_earlier() {
        let block_seconds = 64.0 / 48_000.0;
        let normal = play_notes(1.0);
        let fast = play_notes(1.25);
        let slow = play_notes(0.75);
        assert_eq!(normal.len(), 8);
        assert_eq!(fast.len(), 8);
        for (index, &want) in NOTE_TIMES.iter().enumerate() {
            // Each note sounds within one block of its time on the tempo map,
            // divided by the speed.
            assert!((normal[index].0 - want).abs() <= block_seconds + 1e-9, "note {index}");
            assert!((fast[index].0 - want / 1.25).abs() <= block_seconds + 1e-9, "note {index}");
            assert!((slow[index].0 - want / 0.75).abs() <= block_seconds + 1e-9, "note {index}");
            // The reported song time stays on the tempo map whatever the speed,
            // within the song time one block covers.
            for (speed, played) in [(1.0, &normal), (1.25, &fast), (0.75, &slow)] {
                let song = played[index].1;
                assert!(song >= want && song - want <= block_seconds * speed, "note {index} at {speed}");
            }
        }
    }

    #[test]
    fn speed_is_clamped_and_starts_at_the_file_tempo() {
        let controls = LiveControls::default();
        assert_eq!(controls.speed(), 1.0);
        assert_eq!(controls.song_seconds(), 0.0);
        controls.set_speed(1.25);
        assert_eq!(controls.speed(), 1.25);
        controls.set_speed(3.0);
        assert_eq!(controls.speed(), MAX_SPEED);
        controls.set_speed(0.1);
        assert_eq!(controls.speed(), MIN_SPEED);
        controls.set_speed(f64::NAN);
        assert_eq!(controls.speed(), 1.0);
        // Key and mute changes leave the speed alone.
        controls.set_speed(0.8);
        controls.set(2, &[1]);
        assert_eq!(controls.speed(), 0.8);
    }

    /// The published song time must run at the chosen speed while audio is
    /// rendered.
    #[test]
    fn song_time_runs_at_the_chosen_speed_when_test_soundfont_is_provided() {
        let Ok(path) = env::var("KUMA_TEST_SF2_PATH") else {
            eprintln!("skipping song time test: KUMA_TEST_SF2_PATH is not set");
            return;
        };
        let font = load_sound_font(&fs::read(path).expect("readable")).expect("parses");
        let song = load(&tempo_change_fixture()).expect("fixture loads");
        let mut synth = SoundFontSynth::with_sound_font(&font, &song, 48_000, 512).expect("builds");
        let controls = synth.controls();
        controls.set_speed(1.25);
        let mut out = vec![0.0; 500 * 2];
        // Odd chunk sizes, so blocks are left part-rendered.
        for _ in 0..48 {
            synth.render(&mut out, 500);
        }
        let wall = 48.0 * 500.0 / 48_000.0;
        assert!((controls.song_seconds() - wall * 1.25).abs() < 1e-6);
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

    /// Every file the library can load must schedule to the same length that
    /// RustySynth's own reader reports. Set `KUMA_TEST_MID_DIR`.
    #[test]
    #[ignore]
    fn schedule_length_matches_rustysynth_on_a_real_library() {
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

        let (mut checked, mut fallback, mut differing) = (0, 0, 0);
        for path in &paths {
            let Ok(bytes) = fs::read(path) else { continue };
            let Ok(song) = load(&bytes) else { continue };
            if damaged_original(&song).is_some() {
                fallback += 1;
                continue;
            }
            let mut rewritten = Vec::new();
            if song.smf.write_std(&mut rewritten).is_err() {
                continue;
            }
            let Ok(reference) = MidiFile::new(&mut rewritten.as_slice()) else {
                continue;
            };
            let Ok(events) = schedule(&song) else { continue };
            // `get_length` panics on a file without a single message.
            if events.len() == 1 {
                continue;
            }
            checked += 1;
            let ours = events.last().map_or(0.0, |e| e.seconds);
            if (ours - reference.get_length()).abs() > 0.05 {
                differing += 1;
                if differing <= 10 {
                    println!(
                        "{}: {ours:.1} vs {:.1}",
                        path.display(),
                        reference.get_length()
                    );
                }
            }
        }
        println!("checked {checked}, fallback {fallback}, differing {differing}");
        assert!(checked > 0);
        assert_eq!(differing, 0);
    }

    /// With no mute and no key change, the scheduler must sound like
    /// RustySynth's own sequencer. Set `KUMA_TEST_MID_DIR` and
    /// `KUMA_TEST_SF2_PATH`.
    #[test]
    #[ignore]
    fn scheduler_renders_like_rustysynth_on_a_real_library() {
        let root = env::var("KUMA_TEST_MID_DIR").expect("set KUMA_TEST_MID_DIR");
        let font = env::var("KUMA_TEST_SF2_PATH").expect("set KUMA_TEST_SF2_PATH");
        let font = load_sound_font(&fs::read(font).expect("readable")).expect("parses");

        let mut pending = vec![std::path::PathBuf::from(root)];
        let mut paths = Vec::new();
        while let Some(dir) = pending.pop() {
            for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    pending.push(path);
                } else if path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("mid"))
                {
                    paths.push(path);
                }
            }
        }
        paths.sort();

        const FRAMES: usize = 512;
        const BLOCKS: usize = 20 * 48_000 / FRAMES;
        let (mut checked, mut differing) = (0, 0);
        for path in paths.iter().step_by((paths.len() / 100).max(1)) {
            let Ok(bytes) = fs::read(path) else { continue };
            let Ok(song) = load(&bytes) else { continue };
            if damaged_original(&song).is_some() {
                continue;
            }
            let mut rewritten = Vec::new();
            if song.smf.write_std(&mut rewritten).is_err() {
                continue;
            }
            let Ok(file) = MidiFile::new(&mut rewritten.as_slice()) else {
                continue;
            };
            let Ok(mut ours) = SoundFontSynth::with_sound_font(&font, &song, 48_000, FRAMES) else {
                continue;
            };
            let settings = SynthesizerSettings::new(48_000);
            let mut reference =
                MidiFileSequencer::new(Synthesizer::new(&font, &settings).expect("synth"));
            reference.play(&Arc::new(file), false);

            let (mut left, mut right) = ([0.0; FRAMES], [0.0; FRAMES]);
            let mut out = [0.0; FRAMES * 2];
            let mut worst = 0.0_f32;
            for _ in 0..BLOCKS {
                if reference.end_of_sequence() || ours.is_finished() {
                    break;
                }
                reference.render(&mut left, &mut right);
                ours.render(&mut out, FRAMES);
                for frame in 0..FRAMES {
                    worst = worst
                        .max((out[frame * 2] - left[frame]).abs())
                        .max((out[frame * 2 + 1] - right[frame]).abs());
                }
            }
            checked += 1;
            if worst > 1e-4 {
                differing += 1;
                println!("{}: max difference {worst}", path.display());
            }

            // Changing key and mute in mid-song keeps it playing.
            ours.controls().set(2, &[8]);
            let mut peak = 0.0_f32;
            for _ in 0..(2 * 48_000 / FRAMES) {
                ours.render(&mut out, FRAMES);
                assert!(out.iter().all(|sample| sample.is_finite()));
                peak = out.iter().fold(peak, |peak, s| peak.max(s.abs()));
            }
            if peak < 1e-4 && !ours.is_finished() {
                println!("{}: silent after changing controls", path.display());
            }
        }
        println!("compared {checked}, differing {differing}");
        assert!(checked > 0);
        assert_eq!(differing, 0);
    }

    /// Mute and key must change the sound of a song that is already playing.
    #[test]
    fn live_controls_change_a_playing_song_when_test_soundfont_is_provided() {
        let Ok(path) = env::var("KUMA_TEST_SF2_PATH") else {
            eprintln!("skipping live control test: KUMA_TEST_SF2_PATH is not set");
            return;
        };
        let font = load_sound_font(&fs::read(path).expect("readable")).expect("parses");
        let song = load(&fixture()).expect("fixture loads");
        let render = |semitones: i32, muted: &[u8]| {
            let mut synth = SoundFontSynth::with_sound_font(&font, &song, 48_000, 512)
                .expect("synth builds");
            synth.controls().set(semitones, muted);
            let mut out = vec![0.0; 512 * 2];
            synth.render(&mut out, 512);
            out
        };
        let plain = render(0, &[]);
        assert!(plain.iter().any(|sample| *sample != 0.0));
        assert_ne!(render(5, &[]), plain);
        assert!(render(0, &[0]).iter().all(|sample| sample.abs() < 1e-4));
    }

    #[test]
    fn reverb_amount_changes_the_sound_when_test_soundfont_is_provided() {
        let Ok(path) = env::var("KUMA_TEST_SF2_PATH") else {
            eprintln!("skipping reverb test: KUMA_TEST_SF2_PATH is not set");
            return;
        };
        let font = load_sound_font(&fs::read(path).expect("readable")).expect("parses");
        let song = load(&fixture()).expect("fixture loads");
        let render = |reverb: u8| {
            let mut synth = SoundFontSynth::with_sound_font(&font, &song, 48_000, 512)
                .expect("synth builds");
            synth.controls().set_fx(reverb, 100, None);
            let mut out = vec![0.0; 512 * 2];
            let mut energy = 0.0_f64;
            for _ in 0..200 {
                synth.render(&mut out, 512);
                energy += out.iter().map(|s| f64::from(*s) * f64::from(*s)).sum::<f64>();
            }
            energy
        };
        let dry = render(0);
        let wet = render(200);
        assert!(dry > 0.0);
        assert!((wet - dry).abs() / dry > 0.01, "reverb 0% and 200% sounded the same ({dry} vs {wet})");
    }
}
