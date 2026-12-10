//! Persistent cpal output and the engine control thread.

use std::{
    collections::VecDeque,
    fs,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, SystemTime},
};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use kuma_audio::{Command as EngineCommand, CrossfadeCurve, DeckId, Engine, EngineHandle, EngineCore, Source};
use kuma_midi::Song;
use kuma_synth::{LiveControls, SoundFont, SoundFontSynth, load_sound_font};
use serde_json::Value;
use tauri::{AppHandle, Emitter};

use super::loudness::{GainCell, LoudnessCache, read_gain};
use super::transition::{TransitionMode, TransitionSettings, smart_nonstop_crossfade_due};

pub(crate) const BLOCK_FRAMES: usize = 512;
const CLICK_FADE_MS: f64 = 0.03;
/// Fade into and out of a pause, in seconds.
const PAUSE_FADE_S: f64 = 0.08;
/// Ramp for a volume change, in seconds.
const VOLUME_RAMP_S: f64 = 0.05;
/// Ramp when a measurement finishes while its song is already playing.
const LOUDNESS_LATE_RAMP_S: f64 = 2.0;
/// Ramp when loudness matching is switched on or off.
const LOUDNESS_TOGGLE_RAMP_S: f64 = 0.5;
/// Master limiter ceiling, so loudness boosts never clip.
const LIMITER_CEILING_DB: f32 = -1.0;

pub(crate) struct Snapshot {
    pub(crate) generation: u64,
    pub(crate) frames: Arc<AtomicU64>,
    pub(crate) finished: Arc<AtomicBool>,
    pub(crate) failed: Arc<AtomicBool>,
    pub(crate) transition_point: f64,
    pub(crate) now_playing: Arc<Value>,
    /// Loudness-matching trim for this song; a late measurement updates it.
    pub(crate) loudness_gain: GainCell,
}

pub(crate) enum Command {
    Play {
        source: Box<dyn Source>,
        snapshot: Arc<Snapshot>,
        reply: mpsc::Sender<Result<(), String>>,
    },
    PrepareNext {
        source: Box<dyn Source>,
        snapshot: Arc<Snapshot>,
        reply: mpsc::Sender<Result<(), String>>,
    },
    Stop,
    CancelNext,
    FadeOut { seconds: f64 },
    SetTransition(TransitionSettings),
    SetEq([f32; 5]),
    SetPaused(bool),
    /// Master output gain, `0.0..=1.0`.
    SetVolume(f32),
    /// Turns loudness matching on or off.
    SetLoudness(bool),
    /// A song's measured trim changed; apply it to the decks.
    RefreshLoudness,
}

pub(crate) struct Current {
    pub(crate) generation: u64,
    pub(crate) frames: Arc<AtomicU64>,
    pub(crate) finished: Arc<AtomicBool>,
    pub(crate) failed: Arc<AtomicBool>,
    pub(crate) sample_rate: u32,
}

/// Owns the one persistent output stream. The stream callback owns only the
/// engine core and preallocated stereo scratch; all policy runs elsewhere.
pub struct Player {
    pub(crate) commands: Mutex<mpsc::Sender<Command>>,
    pub(crate) current: Arc<Mutex<Option<Current>>>,
    /// Live controls by generation, with each song's original key name.
    pub(crate) live: Mutex<VecDeque<(u64, Arc<LiveControls>, String)>>,
    pub(crate) soundfont: Mutex<Option<(String, SystemTime, Arc<SoundFont>)>>,
    pub(crate) sample_rate: u32,
    pub(crate) next_generation: AtomicU64,
    pub(crate) transition: Mutex<TransitionSettings>,
    pub(crate) app: Arc<Mutex<Option<AppHandle>>>,
    pub(crate) device_failed: Arc<AtomicBool>,
    /// Per-song loudness measurements, shared with the measuring threads.
    pub(crate) loudness: Arc<Mutex<LoudnessCache>>,
}

impl Player {
    pub(crate) fn sound_font(&self, path: &str) -> Result<Arc<SoundFont>, String> {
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

    pub(crate) fn prepare_source(
        &self,
        soundfont: &Arc<SoundFont>,
        song: &Song,
    ) -> Result<SoundFontSynth, String> {
        if self.sample_rate == 0 {
            return Err("no audio output device".to_owned());
        }
        SoundFontSynth::with_sound_font(soundfont, song, self.sample_rate, BLOCK_FRAMES)
            .map_err(|e| e.to_string())
    }

    pub(crate) fn remember_controls(
        &self,
        generation: u64,
        controls: Arc<LiveControls>,
        key: String,
    ) {
        if let Ok(mut live) = self.live.lock() {
            live.push_back((generation, controls, key));
            // Far more than the two decks, so re-preparing the next song many
            // times cannot push out the one that is playing.
            while live.len() > 256 {
                live.pop_front();
            }
        }
    }

    pub(crate) fn register_app(&self, app: &AppHandle) {
        if let Ok(mut target) = self.app.lock() {
            *target = Some(app.clone());
        }
    }
}

impl Default for Player {
    fn default() -> Self {
        let (sender, receiver) = mpsc::channel();
        let device = cpal::default_host()
            .default_output_device()
            .and_then(|device| device.default_output_config().ok().map(|config| (device, config)));
        let sample_rate = device.as_ref().map_or(0, |(_, config)| config.sample_rate().0);
        let device_failed = Arc::new(AtomicBool::new(false));
        let transition = TransitionSettings::default();
        let app = Arc::new(Mutex::new(None));
        let thread_failed = device_failed.clone();
        let thread_app = app.clone();
        let current = Arc::new(Mutex::new(None));
        let thread_current = current.clone();

        thread::spawn(move || match device {
            Some((device, supported)) => run_device(
                device,
                supported,
                receiver,
                thread_failed,
                thread_app,
                thread_current,
                transition,
            ),
            None => run_without_device(receiver),
        });

        Self {
            commands: Mutex::new(sender),
            current,
            live: Mutex::new(VecDeque::new()),
            soundfont: Mutex::new(None),
            sample_rate,
            next_generation: AtomicU64::new(1),
            transition: Mutex::new(transition),
            app,
            device_failed,
            loudness: Arc::default(),
        }
    }
}

struct Scheduled {
    from: DeckId,
    to: DeckId,
    point_s: f64,
    frames: u32,
}

struct Controller {
    handle: EngineHandle,
    decks: [Option<Arc<Snapshot>>; 2],
    /// The deck holding the current song, set before the engine confirms it.
    active: Option<DeckId>,
    /// The deck holding the prepared next song.
    prepared: Option<DeckId>,
    /// A next song waiting for the other deck to finish fading out.
    waiting: Option<(Box<dyn Source>, Arc<Snapshot>)>,
    scheduled: Option<Scheduled>,
    current: Arc<Mutex<Option<Current>>>,
    settings: TransitionSettings,
    sample_rate: u32,
    failed: Arc<AtomicBool>,
    app: Arc<Mutex<Option<AppHandle>>>,
    paused: bool,
    /// Whether decks get their measured loudness trim (else unity).
    loudness: bool,
}

impl Controller {
    fn new(
        handle: EngineHandle,
        settings: TransitionSettings,
        sample_rate: u32,
        failed: Arc<AtomicBool>,
        app: Arc<Mutex<Option<AppHandle>>>,
        current: Arc<Mutex<Option<Current>>>,
    ) -> Self {
        Self {
            handle,
            decks: std::array::from_fn(|_| None),
            active: None,
            prepared: None,
            waiting: None,
            scheduled: None,
            current,
            settings,
            sample_rate,
            failed,
            app,
            paused: false,
            loudness: true,
        }
    }

    /// Sends each loaded deck its trim: the song's measured gain when
    /// loudness matching is on, unity when off.
    fn apply_trims(&mut self, ramp_s: f64) {
        for deck in [DeckId::A, DeckId::B] {
            if let Some(snapshot) = self.decks[deck_index(deck)].clone() {
                self.send_trim(deck, &snapshot, ramp_s);
            }
        }
    }

    fn send_trim(&mut self, deck: DeckId, snapshot: &Snapshot, ramp_s: f64) {
        let gain = if self.loudness {
            read_gain(&snapshot.loudness_gain)
        } else {
            1.0
        };
        let _ = self.handle.send(EngineCommand::SetTrim {
            deck,
            gain,
            frames: frames_for_seconds(ramp_s, self.sample_rate),
        });
    }

    /// Leaves a pause by cutting the paused song, so none of it is heard
    /// again before the next command (a new song, a stop) takes effect.
    fn drop_pause(&mut self) -> bool {
        if !self.paused {
            return false;
        }
        self.paused = false;
        if let Some(deck) = self.active {
            let _ = self.handle.send(EngineCommand::Stop {
                deck,
                fade_out_frames: 0,
            });
        }
        let _ = self.handle.send(EngineCommand::SetPaused {
            paused: false,
            fade_frames: 0,
        });
        true
    }

    fn run(mut self, receiver: mpsc::Receiver<Command>) {
        loop {
            while let Ok(command) = receiver.try_recv() {
                self.command(command);
            }
            self.tick();
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn command(&mut self, command: Command) {
        match command {
            Command::Play { source, snapshot, reply } => {
                let result = self.play(source, snapshot);
                let _ = reply.send(result);
            }
            Command::PrepareNext { source, snapshot, reply } => {
                let result = self.prepare_next(source, snapshot);
                let _ = reply.send(result);
            }
            Command::CancelNext => {
                self.cancel_next();
            }
            Command::Stop => {
                self.cancel_next();
                self.drop_pause();
                if let Some(deck) = self.active {
                    let _ = self.handle.send(EngineCommand::Stop {
                        deck,
                        fade_out_frames: frames_for_seconds(0.05, self.sample_rate),
                    });
                }
            }
            Command::FadeOut { seconds } => {
                self.cancel_next();
                self.drop_pause();
                if let Some(deck) = self.active {
                    let _ = self.handle.send(EngineCommand::Stop {
                        deck,
                        fade_out_frames: frames_for_seconds(seconds, self.sample_rate),
                    });
                }
            }
            Command::SetTransition(settings) => self.settings = settings,
            Command::SetEq(bands) => {
                let _ = self.handle.send(EngineCommand::SetEq(bands));
            }
            Command::SetPaused(paused) => {
                if paused == self.paused || (paused && self.active.is_none()) {
                    return;
                }
                self.paused = paused;
                let _ = self.handle.send(EngineCommand::SetPaused {
                    paused,
                    fade_frames: frames_for_seconds(PAUSE_FADE_S, self.sample_rate),
                });
            }
            Command::SetVolume(gain) => {
                let gain = if gain.is_finite() { gain.clamp(0.0, 1.0) } else { 1.0 };
                let _ = self.handle.send(EngineCommand::SetMaster {
                    gain,
                    frames: frames_for_seconds(VOLUME_RAMP_S, self.sample_rate),
                });
            }
            Command::SetLoudness(enabled) => {
                if enabled != self.loudness {
                    self.loudness = enabled;
                    self.apply_trims(LOUDNESS_TOGGLE_RAMP_S);
                }
            }
            Command::RefreshLoudness => self.apply_trims(LOUDNESS_LATE_RAMP_S),
        }
    }

    fn play(&mut self, source: Box<dyn Source>, snapshot: Arc<Snapshot>) -> Result<(), String> {
        let deck = self.idle_deck();
        // A paused song is cut, not crossfaded, so it is never heard again.
        let was_paused = self.drop_pause();
        let had_active = !was_paused && self.active.is_some_and(|deck| self.is_active(deck));
        self.load(deck, source, &snapshot)?;
        let frames = frames_for_seconds(CLICK_FADE_MS, self.sample_rate);
        self.send(if had_active {
            EngineCommand::Crossfade {
                to: deck,
                frames,
                curve: CrossfadeCurve::EqualPower,
            }
        } else {
            EngineCommand::Start {
                deck,
                fade_in_frames: frames,
            }
        })?;
        self.decks[deck_index(deck)] = Some(snapshot);
        self.active = Some(deck);
        self.prepared = None;
        self.waiting = None;
        self.scheduled = None;
        Ok(())
    }

    fn prepare_next(&mut self, source: Box<dyn Source>, snapshot: Arc<Snapshot>) -> Result<(), String> {
        self.cancel_next();
        // The other deck may still be fading out the previous song.
        if self.is_active(self.idle_deck()) {
            self.waiting = Some((source, snapshot));
            return Ok(());
        }
        self.arm(source, snapshot)
    }

    fn arm(&mut self, source: Box<dyn Source>, snapshot: Arc<Snapshot>) -> Result<(), String> {
        let deck = self.idle_deck();
        self.load(deck, source, &snapshot)?;
        if let Some(from) = self.active {
            match self.settings.mode {
                TransitionMode::Gapless => {
                    self.send(EngineCommand::ArmOnFinish { deck })?;
                }
                TransitionMode::SmartNonstop => {
                    self.scheduled = Some(Scheduled {
                        from,
                        to: deck,
                        point_s: self.decks[deck_index(from)]
                            .as_ref()
                            .map_or(0.0, |song| song.transition_point),
                        frames: frames_for_seconds(self.settings.crossfade_s, self.sample_rate),
                    });
                }
                TransitionMode::Off => {}
            }
        }
        self.decks[deck_index(deck)] = Some(snapshot);
        self.prepared = Some(deck);
        Ok(())
    }

    /// Forgets the prepared song, unless the engine has already started it.
    fn cancel_next(&mut self) {
        self.waiting = None;
        self.scheduled = None;
        if let Some(deck) = self.prepared
            && !self.is_active(deck)
        {
            self.prepared = None;
            let _ = self.send(EngineCommand::Stop {
                deck,
                fade_out_frames: 0,
            });
        }
    }

    fn load(
        &mut self,
        deck: DeckId,
        source: Box<dyn Source>,
        snapshot: &Snapshot,
    ) -> Result<(), String> {
        self.send(EngineCommand::Load {
            deck,
            source,
            generation: snapshot.generation,
        })?;
        // Before the start, so the first frame is already at its level.
        self.send_trim(deck, snapshot, 0.0);
        Ok(())
    }

    fn send(&mut self, command: EngineCommand) -> Result<(), String> {
        self.handle
            .send(command)
            .map_err(|_| "audio command ring is full".to_owned())
    }

    fn tick(&mut self) {
        self.handle.collect_garbage();
        for deck in [DeckId::A, DeckId::B] {
            if let Some(snapshot) = &self.decks[deck_index(deck)] {
                let status = self.handle.status(deck);
                // Until the engine loads the new song, the status is the old one's.
                if status.generation.load(Ordering::Relaxed) != snapshot.generation {
                    continue;
                }
                snapshot.frames.store(status.frames.load(Ordering::Relaxed), Ordering::Relaxed);
                snapshot.finished.store(status.finished.load(Ordering::Relaxed), Ordering::Relaxed);
                snapshot.failed.store(self.failed.load(Ordering::Relaxed), Ordering::Relaxed);
            }
        }

        if let Some(scheduled) = self.scheduled.as_ref()
            && self.active == Some(scheduled.from)
        {
            let elapsed = self.decks[deck_index(scheduled.from)]
                .as_ref()
                .map_or(0.0, |snapshot| {
                    snapshot.frames.load(Ordering::Relaxed) as f64 / f64::from(self.sample_rate)
                });
            if smart_nonstop_crossfade_due(elapsed, scheduled.point_s) {
                let scheduled = self.scheduled.take().expect("scheduled transition exists");
                let _ = self.handle.send(EngineCommand::Crossfade {
                    to: scheduled.to,
                    frames: scheduled.frames,
                    curve: CrossfadeCurve::EqualPower,
                });
            }
        }

        // The switch counts once the old song has faded out completely.
        if let Some(deck) = self.prepared
            && self.is_active(deck)
            && !self.is_active(other_deck(deck))
        {
            self.prepared = None;
            self.active = Some(deck);
            if let Some(snapshot) = self.decks[deck_index(deck)].clone() {
                if let Ok(mut current) = self.current.lock() {
                    *current = Some(Current {
                        generation: snapshot.generation,
                        frames: snapshot.frames.clone(),
                        finished: snapshot.finished.clone(),
                        failed: snapshot.failed.clone(),
                        sample_rate: self.sample_rate,
                    });
                }
                self.emit_switched(&snapshot);
            }
        }

        if self.waiting.is_some() && !self.is_active(self.idle_deck()) {
            let (source, snapshot) = self.waiting.take().expect("next song is waiting");
            let _ = self.arm(source, snapshot);
        }
    }

    fn is_active(&self, deck: DeckId) -> bool {
        self.handle.status(deck).active.load(Ordering::Relaxed)
    }

    /// The deck that does not hold the current song.
    fn idle_deck(&self) -> DeckId {
        self.active.map_or(DeckId::A, other_deck)
    }

    fn emit_switched(&self, snapshot: &Snapshot) {
        let Ok(app) = self.app.lock() else { return };
        let Some(app) = app.as_ref() else { return };
        let payload = serde_json::json!({
            "generation": snapshot.generation,
            "now_playing": snapshot.now_playing.as_ref(),
        });
        let _ = app.emit("deck-switched", payload);
    }
}

fn run_device(
    device: cpal::Device,
    supported: cpal::SupportedStreamConfig,
    receiver: mpsc::Receiver<Command>,
    failed: Arc<AtomicBool>,
    app: Arc<Mutex<Option<AppHandle>>>,
    current: Arc<Mutex<Option<Current>>>,
    settings: TransitionSettings,
) {
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let sample_rate = config.sample_rate.0;
    let (handle, core) = Engine::with_limiter(sample_rate, BLOCK_FRAMES, LIMITER_CEILING_DB);
    let stream = match format {
        cpal::SampleFormat::F32 => build::<f32>(&device, &config, core, None, failed.clone()),
        cpal::SampleFormat::I16 => build::<i16>(&device, &config, core, None, failed.clone()),
        _ => Err("unsupported output format".to_owned()),
    };
    let Ok(stream) = stream else {
        run_without_device(receiver);
        return;
    };
    if stream.play().is_err() {
        run_without_device(receiver);
        return;
    }
    let _stream = stream;
    Controller::new(handle, settings, sample_rate, failed, app, current).run(receiver);
}

fn run_without_device(receiver: mpsc::Receiver<Command>) {
    for command in receiver {
        match command {
            Command::Play { reply, .. } | Command::PrepareNext { reply, .. } => {
                let _ = reply.send(Err("no audio output device".to_owned()));
            }
            Command::Stop
            | Command::CancelNext
            | Command::FadeOut { .. }
            | Command::SetTransition(_)
            | Command::SetEq(_)
            | Command::SetPaused(_)
            | Command::SetVolume(_)
            | Command::SetLoudness(_)
            | Command::RefreshLoudness => {}
        }
    }
}

fn frames_for_seconds(seconds: f64, sample_rate: u32) -> u32 {
    if !seconds.is_finite() || seconds <= 0.0 {
        return 0;
    }
    (seconds * f64::from(sample_rate)).round().min(f64::from(u32::MAX)) as u32
}

fn other_deck(deck: DeckId) -> DeckId {
    match deck {
        DeckId::A => DeckId::B,
        DeckId::B => DeckId::A,
    }
}

fn deck_index(deck: DeckId) -> usize {
    match deck {
        DeckId::A => 0,
        DeckId::B => 1,
    }
}

pub(crate) fn trim_source(source: &mut dyn Source, seconds: f64, sample_rate: u32) -> f64 {
    let frames = frames_for_seconds(seconds, sample_rate) as usize;
    let mut scratch = vec![0.0_f32; BLOCK_FRAMES * 2];
    let mut remaining = frames;
    while remaining > 0 {
        let count = remaining.min(BLOCK_FRAMES);
        source.render(&mut scratch[..count * 2], count);
        remaining -= count;
    }
    frames as f64 / f64::from(sample_rate.max(1))
}

pub(crate) fn build<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut core: EngineCore,
    progress: Option<Arc<AtomicU64>>,
    failed: Arc<AtomicBool>,
) -> Result<cpal::Stream, String> {
    let channels = usize::from(config.channels);
    let mut stereo = [0.0_f32; BLOCK_FRAMES * 2];
    device
        .build_output_stream(
            config,
            move |out: &mut [T], _| {
                for block in out.chunks_mut(BLOCK_FRAMES * channels) {
                    let count = block.len() / channels;
                    core.process(&mut stereo[..count * 2]);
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
                    if let Some(progress) = &progress {
                        progress.fetch_add(count as u64, Ordering::Relaxed);
                    }
                }
            },
            move |_| failed.store(true, Ordering::Relaxed),
            None,
        )
        .map_err(|e| e.to_string())
}

/// Kept for the existing ignored real-device smoke test.
#[allow(dead_code)]
pub(crate) fn start(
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
    let (mut handle, core) = Engine::new(rate, BLOCK_FRAMES);
    handle
        .send(EngineCommand::Load {
            deck: DeckId::A,
            source: Box::new(synth),
            generation: 1,
        })
        .map_err(|_| "audio command ring is full".to_owned())?;
    handle
        .send(EngineCommand::Start {
            deck: DeckId::A,
            fade_in_frames: 0,
        })
        .map_err(|_| "audio command ring is full".to_owned())?;
    let stream = match format {
        cpal::SampleFormat::F32 => build::<f32>(&device, &config, core, Some(frames), failed),
        cpal::SampleFormat::I16 => build::<i16>(&device, &config, core, Some(frames), failed),
        _ => return Err("unsupported output format".to_owned()),
    }?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((Playback { _stream: stream }, rate))
}

#[allow(dead_code)]
pub(crate) struct Playback {
    _stream: cpal::Stream,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::catalog::{companion_path, list_songs_inner as list_songs};
    use kuma_midi::load_ncn;
    use std::{path::PathBuf, thread};

    /// Bounded real-library and real-output smoke test. It requires
    /// KUMA_NCN_ROOT and KUMA_SOUNDFONT and is intentionally ignored in CI.
    #[test]
    #[ignore]
    fn real_songs_render_and_reach_the_audio_device() {
        const SAMPLE_SIZE: usize = 25;

        let root = std::env::var("KUMA_NCN_ROOT").unwrap();
        let path = std::env::var("KUMA_SOUNDFONT").unwrap();
        let player = Player::default();
        let font = player.sound_font(&path).unwrap();
        let songs = list_songs(root.clone()).unwrap();
        let root = PathBuf::from(root);
        let sample: Vec<_> = songs
            .iter()
            .step_by((songs.len() / SAMPLE_SIZE).max(1))
            .take(SAMPLE_SIZE)
            .collect();

        let mut first_playable = None;
        for entry in &sample {
            let read = |kind: &str, name: &str| {
                companion_path(&root, kind, &entry.folder, name)
                    .and_then(|path| fs::read(path).map_err(|e| e.to_string()))
            };
            let (Ok(song), Ok(lyrics), Ok(cursor)) = (
                read("SONG", &entry.mid),
                read("LYRICS", &entry.lyr),
                read("CURSOR", &entry.cur),
            )
            else {
                continue;
            };
            let Ok(ncn) = load_ncn(&song, &lyrics, &cursor) else {
                continue;
            };
            let Ok(mut synth) = SoundFontSynth::with_sound_font(&font, &ncn.song, 48_000, BLOCK_FRAMES)
            else {
                continue;
            };
            let mut block = [0.0_f32; BLOCK_FRAMES * 2];
            for _ in 0..(10 * 48_000 / BLOCK_FRAMES) {
                synth.render(&mut block, BLOCK_FRAMES);
            }
            first_playable.get_or_insert((*entry, ncn));
        }

        let (_entry, ncn) = first_playable.expect("at least one sampled song should parse");
        let frames = Arc::new(AtomicU64::new(0));
        let (_playback, rate) =
            start(&font, &ncn.song, frames.clone(), Arc::default()).unwrap();
        thread::sleep(Duration::from_secs(2));
        assert!(frames.load(Ordering::Relaxed) as f64 / f64::from(rate) > 1.0);
    }
}

#[cfg(test)]
mod controller_tests {
    use super::*;

    const RATE: u32 = 1_000;

    struct Tone(usize);

    impl Source for Tone {
        fn render(&mut self, out: &mut [f32], frames: usize) {
            out[..frames * 2].fill(0.1);
            self.0 = self.0.saturating_sub(frames);
        }

        fn is_finished(&self) -> bool {
            self.0 == 0
        }
    }

    fn snapshot(generation: u64) -> Arc<Snapshot> {
        Arc::new(Snapshot {
            generation,
            frames: Arc::default(),
            finished: Arc::default(),
            failed: Arc::default(),
            transition_point: 0.2,
            now_playing: Arc::new(Value::Null),
            loudness_gain: super::super::loudness::gain_cell(1.0),
        })
    }

    struct Rig {
        controller: Controller,
        core: EngineCore,
    }

    impl Rig {
        fn new(mode: &str) -> Self {
            let (handle, core) = Engine::new(RATE, BLOCK_FRAMES);
            let settings = TransitionSettings::new(mode, 0.1).unwrap();
            let controller = Controller::new(
                handle,
                settings,
                RATE,
                Arc::default(),
                Arc::default(),
                Arc::default(),
            );
            Self { controller, core }
        }

        fn run(&mut self, milliseconds: usize) {
            for _ in 0..milliseconds / 10 {
                self.core.process(&mut [0.0; 20]);
                self.controller.tick();
            }
        }

        /// Output level of the next frame (the test tones are constant).
        fn level(&mut self) -> f32 {
            let mut out = [0.0; 20];
            self.core.process(&mut out);
            self.controller.tick();
            out[18]
        }

        fn current(&self) -> Option<u64> {
            self.controller.current.lock().unwrap().as_ref().map(|c| c.generation)
        }

        fn play(&mut self, generation: u64, length: usize) {
            self.controller
                .play(Box::new(Tone(length)), snapshot(generation))
                .unwrap();
        }

        fn prepare(&mut self, generation: u64, length: usize) {
            self.controller
                .prepare_next(Box::new(Tone(length)), snapshot(generation))
                .unwrap();
        }
    }

    #[test]
    fn position_follows_every_automatic_transition() {
        for mode in ["Gapless", "SmartNonstop"] {
            let mut rig = Rig::new(mode);
            rig.play(1, 500);
            // Prepared straight away, before the engine has run at all.
            rig.prepare(2, 500);
            rig.run(800);
            assert_eq!(rig.current(), Some(2), "{mode}");
            rig.prepare(3, 500);
            rig.run(600);
            assert_eq!(rig.current(), Some(3), "{mode}");
        }
    }

    #[test]
    fn a_cancelled_next_song_never_starts() {
        for mode in ["Gapless", "SmartNonstop"] {
            let mut rig = Rig::new(mode);
            rig.play(1, 500);
            rig.run(50);
            rig.prepare(2, 500);
            rig.run(50);
            rig.controller.command(Command::CancelNext);
            rig.run(800);
            assert_eq!(rig.current(), None, "{mode}");
            assert!(!rig.controller.is_active(DeckId::B), "{mode}");
        }
    }

    fn frames(rig: &Rig) -> u64 {
        rig.controller.handle.status(DeckId::A).frames.load(Ordering::Relaxed)
    }

    #[test]
    fn a_paused_song_holds_its_place_and_resumes() {
        let mut rig = Rig::new("Off");
        rig.play(1, 5_000);
        rig.run(200);
        rig.controller.command(Command::SetPaused(true));
        rig.run(200);
        let held = frames(&rig);
        rig.run(500);
        assert_eq!(frames(&rig), held);
        rig.controller.command(Command::SetPaused(false));
        rig.run(200);
        assert!(frames(&rig) > held);
    }

    #[test]
    fn a_paused_transition_waits_for_the_resume() {
        let mut rig = Rig::new("Gapless");
        rig.play(1, 300);
        rig.prepare(2, 500);
        rig.run(100);
        rig.controller.command(Command::SetPaused(true));
        rig.run(800);
        // Still the first song: the switch would have set the current one.
        assert_eq!(rig.current(), None);
        assert!(rig.controller.is_active(DeckId::A));
        rig.controller.command(Command::SetPaused(false));
        rig.run(600);
        assert_eq!(rig.current(), Some(2));
    }

    #[test]
    fn playing_a_new_song_ends_the_pause() {
        let mut rig = Rig::new("Off");
        rig.play(1, 5_000);
        rig.run(100);
        rig.controller.command(Command::SetPaused(true));
        rig.run(200);
        rig.play(2, 5_000);
        rig.run(300);
        assert!(!rig.controller.paused);
        assert!(rig.controller.is_active(DeckId::B));
        assert!(!rig.controller.is_active(DeckId::A));
    }

    #[test]
    fn loudness_trim_follows_the_switch_and_late_measurements() {
        let mut rig = Rig::new("Off");
        let song = snapshot(1);
        song.loudness_gain.store(2.0_f32.to_bits(), Ordering::Relaxed);
        rig.controller.play(Box::new(Tone(100_000)), song.clone()).unwrap();
        rig.run(100);
        assert!((rig.level() - 0.2).abs() < 1e-6, "measured trim from the first frames");

        rig.controller.command(Command::SetLoudness(false));
        rig.run(1_000);
        assert!((rig.level() - 0.1).abs() < 1e-6, "switch off: unity");

        rig.controller.command(Command::SetLoudness(true));
        song.loudness_gain.store(0.5_f32.to_bits(), Ordering::Relaxed);
        rig.controller.command(Command::RefreshLoudness);
        rig.run(100);
        let ramping = rig.level();
        assert!(ramping > 0.05 && ramping < 0.2, "late result ramps, no jump: {ramping}");
        rig.run(3_000);
        assert!((rig.level() - 0.05).abs() < 1e-6, "late measurement applied");

        // The next song starts at its own trim, not the previous one's.
        let next = snapshot(2);
        next.loudness_gain.store(1.5_f32.to_bits(), Ordering::Relaxed);
        rig.controller.play(Box::new(Tone(100_000)), next).unwrap();
        rig.run(200);
        assert!((rig.level() - 0.15).abs() < 1e-6);
    }

    #[test]
    fn preparing_during_a_manual_change_does_not_replace_the_new_song() {
        let mut rig = Rig::new("Gapless");
        rig.play(1, 5_000);
        rig.run(50);
        rig.play(2, 300);
        rig.prepare(3, 500);
        rig.run(600);
        assert_eq!(rig.current(), Some(3));
    }
}
