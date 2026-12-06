//! Persistent cpal output and the engine control thread.

use std::{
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
use kuma_synth::{SoundFont, SoundFontSynth, load_sound_font};
use serde_json::Value;
use tauri::{AppHandle, Emitter};

use super::transition::{TransitionMode, TransitionSettings, smart_nonstop_crossfade_due};

pub(crate) const BLOCK_FRAMES: usize = 512;
const CLICK_FADE_MS: f64 = 0.03;

pub(crate) struct Snapshot {
    pub(crate) generation: u64,
    pub(crate) frames: Arc<AtomicU64>,
    pub(crate) finished: Arc<AtomicBool>,
    pub(crate) failed: Arc<AtomicBool>,
    pub(crate) transition_point: f64,
    pub(crate) now_playing: Arc<Value>,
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
    FadeOut { seconds: f64 },
    SetTransition(TransitionSettings),
    SetEq([f32; 5]),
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
    pub(crate) current: Mutex<Option<Current>>,
    pub(crate) soundfont: Mutex<Option<(String, SystemTime, Arc<SoundFont>)>>,
    pub(crate) sample_rate: u32,
    pub(crate) next_generation: AtomicU64,
    pub(crate) transition: Mutex<TransitionSettings>,
    pub(crate) app: Arc<Mutex<Option<AppHandle>>>,
    pub(crate) device_failed: Arc<AtomicBool>,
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
    ) -> Result<(SoundFontSynth, bool), String> {
        if self.sample_rate == 0 {
            return Err("no audio output device".to_owned());
        }
        let synth = SoundFontSynth::with_sound_font(soundfont, song, self.sample_rate, BLOCK_FRAMES)
            .map_err(|e| e.to_string())?;
        let pitch_applied = !synth.used_original_bytes();
        Ok((synth, pitch_applied))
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

        thread::spawn(move || match device {
            Some((device, supported)) => run_device(
                device,
                supported,
                receiver,
                thread_failed,
                thread_app,
                transition,
            ),
            None => run_without_device(receiver),
        });

        Self {
            commands: Mutex::new(sender),
            current: Mutex::new(None),
            soundfont: Mutex::new(None),
            sample_rate,
            next_generation: AtomicU64::new(1),
            transition: Mutex::new(transition),
            app,
            device_failed,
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
    active: Option<DeckId>,
    scheduled: Option<Scheduled>,
    settings: TransitionSettings,
    sample_rate: u32,
    failed: Arc<AtomicBool>,
    app: Arc<Mutex<Option<AppHandle>>>,
}

impl Controller {
    fn new(
        handle: EngineHandle,
        settings: TransitionSettings,
        sample_rate: u32,
        failed: Arc<AtomicBool>,
        app: Arc<Mutex<Option<AppHandle>>>,
    ) -> Self {
        Self {
            handle,
            decks: std::array::from_fn(|_| None),
            active: None,
            scheduled: None,
            settings,
            sample_rate,
            failed,
            app,
        }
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
            Command::Stop => {
                if let Some(deck) = self.active {
                    let _ = self.handle.send(EngineCommand::Stop {
                        deck,
                        fade_out_frames: frames_for_seconds(0.05, self.sample_rate),
                    });
                }
                self.scheduled = None;
            }
            Command::FadeOut { seconds } => {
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
        }
    }

    fn play(&mut self, source: Box<dyn Source>, snapshot: Arc<Snapshot>) -> Result<(), String> {
        let deck = self.idle_deck();
        let had_active = self.active_deck();
        self.handle
            .send(EngineCommand::Load {
                deck,
                source,
                generation: snapshot.generation,
            })
            .map_err(|_| "audio command ring is full".to_owned())?;
        if had_active.is_some() {
            self.handle
                .send(EngineCommand::Crossfade {
                    to: deck,
                    frames: frames_for_seconds(CLICK_FADE_MS, self.sample_rate),
                    curve: CrossfadeCurve::EqualPower,
                })
                .map_err(|_| "audio command ring is full".to_owned())?;
        } else {
            self.handle
                .send(EngineCommand::Start {
                    deck,
                    fade_in_frames: frames_for_seconds(CLICK_FADE_MS, self.sample_rate),
                })
                .map_err(|_| "audio command ring is full".to_owned())?;
        }
        self.decks[deck_index(deck)] = Some(snapshot);
        self.scheduled = None;
        Ok(())
    }

    fn prepare_next(&mut self, source: Box<dyn Source>, snapshot: Arc<Snapshot>) -> Result<(), String> {
        let deck = self.idle_deck();
        self.handle
            .send(EngineCommand::Load {
                deck,
                source,
                generation: snapshot.generation,
            })
            .map_err(|_| "audio command ring is full".to_owned())?;
        if let Some(from) = self.active_deck() {
            match self.settings.mode {
                TransitionMode::Gapless => {
                    self.handle
                        .send(EngineCommand::ArmOnFinish { deck })
                        .map_err(|_| "audio command ring is full".to_owned())?;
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
        Ok(())
    }

    fn tick(&mut self) {
        self.handle.collect_garbage();
        for deck in [DeckId::A, DeckId::B] {
            if let Some(snapshot) = &self.decks[deck_index(deck)] {
                let status = self.handle.status(deck);
                snapshot.frames.store(status.frames.load(Ordering::Relaxed), Ordering::Relaxed);
                snapshot.finished.store(status.finished.load(Ordering::Relaxed), Ordering::Relaxed);
                snapshot.failed.store(self.failed.load(Ordering::Relaxed), Ordering::Relaxed);
            }
        }

        if let Some(scheduled) = self.scheduled.as_ref()
            && self.active_deck() == Some(scheduled.from)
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

        let next_active = self.active_deck();
        if next_active != self.active {
            self.active = next_active;
            if let Some(deck) = next_active {
                if let Some(snapshot) = &self.decks[deck_index(deck)] {
                    self.emit_switched(snapshot);
                }
            }
        }
    }

    fn active_deck(&self) -> Option<DeckId> {
        [DeckId::A, DeckId::B]
            .into_iter()
            .find(|deck| self.handle.status(*deck).active.load(Ordering::Relaxed))
    }

    fn idle_deck(&self) -> DeckId {
        if let Some(active) = self.active_deck() {
            return match active {
                DeckId::A => DeckId::B,
                DeckId::B => DeckId::A,
            };
        }
        [DeckId::A, DeckId::B]
            .into_iter()
            .find(|deck| !self.handle.status(*deck).active.load(Ordering::Relaxed))
            .unwrap_or(DeckId::A)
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
    settings: TransitionSettings,
) {
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let sample_rate = config.sample_rate.0;
    let (handle, core) = Engine::new(sample_rate, BLOCK_FRAMES);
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
    Controller::new(handle, settings, sample_rate, failed, app).run(receiver);
}

fn run_without_device(receiver: mpsc::Receiver<Command>) {
    for command in receiver {
        match command {
            Command::Play { reply, .. } | Command::PrepareNext { reply, .. } => {
                let _ = reply.send(Err("no audio output device".to_owned()));
            }
            Command::Stop
            | Command::FadeOut { .. }
            | Command::SetTransition(_)
            | Command::SetEq(_) => {}
        }
    }
}

fn frames_for_seconds(seconds: f64, sample_rate: u32) -> u32 {
    if !seconds.is_finite() || seconds <= 0.0 {
        return 0;
    }
    (seconds * f64::from(sample_rate)).round().min(f64::from(u32::MAX)) as u32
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
) -> Result<(Playback, u32, bool), String> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("no audio output device")?;
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let rate = config.sample_rate.0;
    let synth = SoundFontSynth::with_sound_font(soundfont, song, rate, BLOCK_FRAMES)
        .map_err(|e| e.to_string())?;
    let pitch_applied = !synth.used_original_bytes();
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
    Ok((Playback { _stream: stream }, rate, pitch_applied))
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
        let (_playback, rate, _pitch_applied) =
            start(&font, &ncn.song, frames.clone(), Arc::default()).unwrap();
        thread::sleep(Duration::from_secs(2));
        assert!(frames.load(Ordering::Relaxed) as f64 / f64::from(rate) > 1.0);
    }
}
