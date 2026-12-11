//! Real-time-safe dual-deck engine control and rendering.

use std::fmt;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};

use rtrb::{Consumer, PopError, Producer, PushError, RingBuffer};

use crate::{Clock, Curve, Eq, Limiter, Mixer, Source};

const COMMAND_CAPACITY: usize = 32;
const RETIRE_CAPACITY: usize = 16;
const RETIRED_FALLBACK_CAPACITY: usize = 4;

/// Identifies one of the engine's two playback decks.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DeckId {
    /// The first deck.
    A,
    /// The second deck.
    B,
}

impl DeckId {
    const fn index(self) -> usize {
        match self {
            Self::A => 0,
            Self::B => 1,
        }
    }
}

/// Interpolation law for an engine crossfade.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CrossfadeCurve {
    /// Straight amplitude interpolation.
    Linear,
    /// Equal-power cosine/sine interpolation.
    EqualPower,
}

impl From<CrossfadeCurve> for Curve {
    fn from(curve: CrossfadeCurve) -> Self {
        match curve {
            CrossfadeCurve::Linear => Self::Linear,
            CrossfadeCurve::EqualPower => Self::EqualPower,
        }
    }
}

/// A command transferred from the control thread to the audio callback.
pub enum Command {
    /// Replaces a deck's prepared source and resets its position.
    Load {
        /// Deck receiving the source.
        deck: DeckId,
        /// Prepared source. Construction must happen off the callback thread.
        source: Box<dyn Source>,
        /// New generation assigned to the source.
        generation: u64,
    },
    /// Starts a loaded deck, optionally ramping from silence.
    Start {
        /// Deck to start.
        deck: DeckId,
        /// Number of frames in the fade-in.
        fade_in_frames: u32,
    },
    /// Stops a deck and retires its source after the fade-out.
    Stop {
        /// Deck to stop.
        deck: DeckId,
        /// Number of frames in the fade-out.
        fade_out_frames: u32,
    },
    /// Crossfades from the currently active deck to `to`.
    Crossfade {
        /// Destination deck.
        to: DeckId,
        /// Number of frames in the crossfade.
        frames: u32,
        /// Crossfade interpolation law.
        curve: CrossfadeCurve,
    },
    /// Arms a loaded deck to start after the active deck finishes.
    ArmOnFinish {
        /// Deck to start gaplessly.
        deck: DeckId,
    },
    /// Ramps the master bus gain.
    SetMaster {
        /// Target master gain.
        gain: f32,
        /// Number of frames in the ramp.
        frames: u32,
    },
    /// Sets the post-mix 5-band EQ, in dB per band (clamped to `-8..=8`).
    ///
    /// Bands, low to high: 90 Hz low-shelf, 250 Hz peak (Q 1), 1000 Hz peak
    /// (Q 0.9), 3000 Hz peak (Q 1), 8000 Hz high-shelf. Coefficients are
    /// recomputed once when this command is applied, never per frame.
    SetEq([f32; crate::eq::BAND_COUNT]),
    /// Ramps a deck's trim, the loudness-matching gain applied on top of its
    /// fader. [`Command::Load`] resets the trim to 1.0, so send this after the
    /// load and before the start.
    SetTrim {
        /// Deck to trim.
        deck: DeckId,
        /// Target linear gain.
        gain: f32,
        /// Number of frames in the ramp.
        frames: u32,
    },
    /// Pauses or resumes the whole output. Once the fade reaches silence the
    /// callback writes zeros and no deck, clock or transition advances, so a
    /// resumed song continues from the same frame.
    SetPaused {
        /// Whether output should be paused.
        paused: bool,
        /// Number of frames in the fade to silence or back to full level.
        fade_frames: u32,
    },
}

impl fmt::Debug for Command {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Load {
                deck, generation, ..
            } => formatter
                .debug_struct("Load")
                .field("deck", deck)
                .field("generation", generation)
                .finish(),
            Self::Start {
                deck,
                fade_in_frames,
            } => formatter
                .debug_struct("Start")
                .field("deck", deck)
                .field("fade_in_frames", fade_in_frames)
                .finish(),
            Self::Stop {
                deck,
                fade_out_frames,
            } => formatter
                .debug_struct("Stop")
                .field("deck", deck)
                .field("fade_out_frames", fade_out_frames)
                .finish(),
            Self::Crossfade { to, frames, curve } => formatter
                .debug_struct("Crossfade")
                .field("to", to)
                .field("frames", frames)
                .field("curve", curve)
                .finish(),
            Self::ArmOnFinish { deck } => formatter
                .debug_struct("ArmOnFinish")
                .field("deck", deck)
                .finish(),
            Self::SetMaster { gain, frames } => formatter
                .debug_struct("SetMaster")
                .field("gain", gain)
                .field("frames", frames)
                .finish(),
            Self::SetEq(bands) => formatter
                .debug_struct("SetEq")
                .field("bands", bands)
                .finish(),
            Self::SetTrim { deck, gain, frames } => formatter
                .debug_struct("SetTrim")
                .field("deck", deck)
                .field("gain", gain)
                .field("frames", frames)
                .finish(),
            Self::SetPaused {
                paused,
                fade_frames,
            } => formatter
                .debug_struct("SetPaused")
                .field("paused", paused)
                .field("fade_frames", fade_frames)
                .finish(),
        }
    }
}

/// Compatibility alias for callers that prefer an explicit command name.
pub type EngineCommand = Command;

/// Atomics describing one deck's current generation and render state.
pub struct DeckStatus {
    /// Generation currently loaded on this deck.
    pub generation: AtomicU64,
    /// Frames rendered for the current generation.
    pub frames: AtomicU64,
    /// Whether the source has reported its end.
    pub finished: AtomicBool,
    /// Whether the deck is currently started.
    pub active: AtomicBool,
}

impl DeckStatus {
    fn new() -> Self {
        Self {
            generation: AtomicU64::new(0),
            frames: AtomicU64::new(0),
            finished: AtomicBool::new(false),
            active: AtomicBool::new(false),
        }
    }
}

/// Control-thread side of [`Engine`].
pub struct EngineHandle {
    commands: Producer<Command>,
    retired: Consumer<Box<dyn Source>>,
    statuses: [Arc<DeckStatus>; 2],
}

impl EngineHandle {
    /// Sends one command to the audio callback without blocking.
    pub fn send(&mut self, command: Command) -> Result<(), Command> {
        self.commands.push(command).map_err(|error| match error {
            PushError::Full(command) => command,
        })
    }

    /// Returns atomics for a deck; loading them never locks the engine.
    pub fn status(&self, deck: DeckId) -> &DeckStatus {
        &self.statuses[deck.index()]
    }

    /// Drops sources retired by the callback. Call this from the control thread.
    pub fn collect_garbage(&mut self) -> usize {
        let mut collected = 0;
        while let Ok(source) = self.retired.pop() {
            drop(source);
            collected += 1;
        }
        collected
    }
}

#[derive(Clone, Copy, Default)]
struct DeckRuntime {
    stop_remaining: u32,
    active: bool,
    finished: bool,
    retire_pending: bool,
}

#[derive(Clone, Copy)]
struct CrossfadeRuntime {
    from: DeckId,
    to: DeckId,
    remaining: u32,
}

/// Audio-callback side of [`Engine`].
pub struct EngineCore {
    mixer: Mixer,
    eq: Eq,
    commands: Consumer<Command>,
    retired: Producer<Box<dyn Source>>,
    retired_fallback: [Option<Box<dyn Source>>; RETIRED_FALLBACK_CAPACITY],
    statuses: [Arc<DeckStatus>; 2],
    decks: [DeckRuntime; 2],
    armed: Option<DeckId>,
    gapless_pending: Option<(DeckId, DeckId)>,
    crossfade: Option<CrossfadeRuntime>,
    clock: Clock,
    pause: PauseRuntime,
    /// Master look-ahead limiter; `None` for an engine built with [`Engine::new`].
    limiter: Option<Limiter>,
}

/// Output gain for pause and resume, ramped linearly per frame.
#[derive(Clone, Copy)]
struct PauseRuntime {
    paused: bool,
    gain: f32,
    step: f32,
}

impl PauseRuntime {
    const fn running() -> Self {
        Self {
            paused: false,
            gain: 1.0,
            step: 0.0,
        }
    }

    fn set(&mut self, paused: bool, fade_frames: u32) {
        self.paused = paused;
        let target = if paused { 0.0 } else { 1.0 };
        if fade_frames == 0 {
            self.gain = target;
            self.step = 0.0;
        } else {
            self.step = (target - self.gain) / fade_frames as f32;
        }
    }

    /// Fully paused: nothing is rendered and nothing advances.
    fn silent(&self) -> bool {
        self.paused && self.gain <= 0.0
    }

    /// Gain for the current frame, then advances any ramp by one frame.
    fn next_gain(&mut self) -> f32 {
        let gain = self.gain;
        if self.step != 0.0 {
            let target = if self.paused { 0.0 } else { 1.0 };
            self.gain += self.step;
            let reached = if self.step < 0.0 {
                self.gain <= target
            } else {
                self.gain >= target
            };
            if reached {
                self.gain = target;
                self.step = 0.0;
            }
        }
        gain
    }
}

impl EngineCore {
    /// Renders interleaved stereo frames. This path performs no allocation,
    /// locking, I/O, or logging.
    #[allow(clippy::chunks_exact_to_as_chunks)]
    pub fn process(&mut self, out: &mut [f32]) {
        let usable = out.len() - (out.len() % 2);
        if usable < out.len() {
            out[usable] = 0.0;
        }

        self.flush_retired_fallback();
        self.finish_pending_retires();
        self.drain_commands();

        for frame in out[..usable].chunks_exact_mut(2) {
            if self.pause.silent() {
                frame.fill(0.0);
                continue;
            }
            if let Some((from, to)) = self.gapless_pending.take() {
                self.start_gapless(from, to);
            }

            self.mixer.process(frame);
            self.eq.process(frame);
            if let Some(limiter) = &mut self.limiter {
                limiter.process_frame(frame);
            }
            let gain = self.pause.next_gain();
            if gain < 1.0 {
                frame[0] *= gain;
                frame[1] *= gain;
            }
            self.clock.advance(1);
            self.update_frame_status();
            self.update_finished_and_transitions();
        }

        self.finish_pending_retires();
        self.flush_retired_fallback();
    }

    /// Sample clock advanced by [`Self::process`].
    pub fn clock(&self) -> Clock {
        self.clock
    }

    fn drain_commands(&mut self) {
        loop {
            let blocked = match self.commands.peek() {
                Ok(Command::Load { deck, .. }) => self.deck_has_source(*deck) && !self.can_retire(),
                Ok(Command::Stop {
                    deck,
                    fade_out_frames: 0,
                }) => self.deck_has_source(*deck) && !self.can_retire(),
                Ok(_) => false,
                Err(_) => return,
            };
            if blocked {
                return;
            }

            let command = match self.commands.pop() {
                Ok(command) => command,
                Err(PopError::Empty) => return,
            };
            self.apply(command);
        }
    }

    fn apply(&mut self, command: Command) {
        match command {
            Command::Load {
                deck,
                source,
                generation,
            } => self.load(deck, source, generation),
            Command::Start {
                deck,
                fade_in_frames,
            } => self.start(deck, fade_in_frames),
            Command::Stop {
                deck,
                fade_out_frames,
            } => self.stop(deck, fade_out_frames),
            Command::Crossfade { to, frames, curve } => self.crossfade(to, frames, curve),
            Command::ArmOnFinish { deck } => self.arm_on_finish(deck),
            Command::SetMaster { gain, frames } => self.mixer.set_master_gain(gain, frames),
            Command::SetEq(bands) => self.eq.set_gains(bands),
            Command::SetTrim { deck, gain, frames } => self.deck_mut(deck).set_trim(gain, frames),
            Command::SetPaused {
                paused,
                fade_frames,
            } => self.pause.set(paused, fade_frames),
        }
    }

    fn load(&mut self, deck: DeckId, source: Box<dyn Source>, generation: u64) {
        self.disarm(deck);
        self.retire_deck(deck);
        self.deck_mut(deck).install_source(source);
        self.deck_mut(deck).set_gain(0.0, 0);
        self.deck_mut(deck).set_trim(1.0, 0);
        self.decks[deck.index()] = DeckRuntime::default();
        let status = &self.statuses[deck.index()];
        status.generation.store(generation, Ordering::Relaxed);
        status.frames.store(0, Ordering::Relaxed);
        status.finished.store(false, Ordering::Relaxed);
        status.active.store(false, Ordering::Relaxed);
    }

    fn start(&mut self, deck: DeckId, fade_in_frames: u32) {
        if !self.deck_has_source(deck) {
            return;
        }
        if self.active_deck_excluding(deck).is_none() {
            self.mixer.set_crossfade(deck_position(deck), 0);
        }
        self.deck_mut(deck).set_gain(1.0, fade_in_frames);
        let runtime = &mut self.decks[deck.index()];
        runtime.active = true;
        runtime.finished = false;
        runtime.stop_remaining = 0;
        let status = &self.statuses[deck.index()];
        status.finished.store(false, Ordering::Relaxed);
        status.active.store(true, Ordering::Relaxed);
    }

    fn stop(&mut self, deck: DeckId, fade_out_frames: u32) {
        self.disarm(deck);
        if !self.deck_has_source(deck) {
            return;
        }
        self.deck_mut(deck).set_gain(0.0, fade_out_frames);
        self.decks[deck.index()].stop_remaining = fade_out_frames;
        if fade_out_frames == 0 {
            self.retire_deck(deck);
        }
    }

    fn crossfade(&mut self, to: DeckId, frames: u32, curve: CrossfadeCurve) {
        if !self.deck_has_source(to) {
            return;
        }
        let from = self.active_deck_excluding(to);
        self.mixer.set_crossfade_curve(curve.into());
        self.mixer.set_crossfade(deck_position(to), frames);
        self.deck_mut(to).set_gain(1.0, 0);
        self.decks[to.index()].active = true;
        self.decks[to.index()].finished = false;
        self.statuses[to.index()]
            .active
            .store(true, Ordering::Relaxed);
        self.statuses[to.index()]
            .finished
            .store(false, Ordering::Relaxed);

        if let Some(from) = from {
            self.crossfade = Some(CrossfadeRuntime {
                from,
                to,
                remaining: frames,
            });
            if frames == 0 {
                self.finish_crossfade(from, to);
            }
        }
    }

    fn arm_on_finish(&mut self, deck: DeckId) {
        if !self.deck_has_source(deck) {
            return;
        }
        self.armed = Some(deck);
        if let Some(from) = self.active_deck_excluding(deck) {
            if self.deck_source_finished(from) {
                self.gapless_pending = Some((from, deck));
            }
        }
    }

    /// A replaced or stopped deck must not start by itself later.
    fn disarm(&mut self, deck: DeckId) {
        if self.armed == Some(deck) {
            self.armed = None;
            self.gapless_pending = None;
        }
    }

    fn start_gapless(&mut self, from: DeckId, to: DeckId) {
        if !self.deck_has_source(to) {
            return;
        }
        self.deck_mut(from).set_gain(0.0, 0);
        self.decks[from.index()].active = false;
        self.statuses[from.index()]
            .active
            .store(false, Ordering::Relaxed);
        self.retire_deck(from);

        self.mixer.set_crossfade(deck_position(to), 0);
        self.deck_mut(to).set_gain(1.0, 0);
        self.decks[to.index()].active = true;
        self.decks[to.index()].finished = false;
        self.decks[to.index()].stop_remaining = 0;
        self.statuses[to.index()]
            .active
            .store(true, Ordering::Relaxed);
        self.statuses[to.index()]
            .finished
            .store(false, Ordering::Relaxed);
        self.armed = None;
    }

    fn update_frame_status(&mut self) {
        for deck in [DeckId::A, DeckId::B] {
            if self.decks[deck.index()].active && self.deck_has_source(deck) {
                self.statuses[deck.index()]
                    .frames
                    .fetch_add(1, Ordering::Relaxed);
            }
            let runtime = &mut self.decks[deck.index()];
            if runtime.stop_remaining > 0 {
                runtime.stop_remaining -= 1;
                if runtime.stop_remaining == 0 {
                    self.retire_deck(deck);
                }
            }
        }
    }

    fn update_finished_and_transitions(&mut self) {
        for deck in [DeckId::A, DeckId::B] {
            if !self.decks[deck.index()].active || !self.deck_source_finished(deck) {
                continue;
            }
            if !self.decks[deck.index()].finished {
                self.decks[deck.index()].finished = true;
                self.statuses[deck.index()]
                    .finished
                    .store(true, Ordering::Relaxed);
            }
        }

        if let Some(to) = self.armed {
            if let Some(from) = self.active_deck_excluding(to) {
                if self.decks[from.index()].finished {
                    self.gapless_pending = Some((from, to));
                }
            }
        }

        if let Some(mut transition) = self.crossfade {
            if transition.remaining > 0 {
                transition.remaining -= 1;
                self.crossfade = Some(transition);
            }
            if transition.remaining == 0 {
                self.finish_crossfade(transition.from, transition.to);
            }
        }
    }

    fn finish_crossfade(&mut self, from: DeckId, to: DeckId) {
        self.crossfade = None;
        self.deck_mut(from).set_gain(0.0, 0);
        self.decks[from.index()].active = false;
        self.statuses[from.index()]
            .active
            .store(false, Ordering::Relaxed);
        self.retire_deck(from);
        self.decks[to.index()].active = true;
        self.statuses[to.index()]
            .active
            .store(true, Ordering::Relaxed);
    }

    fn finish_pending_retires(&mut self) {
        for deck in [DeckId::A, DeckId::B] {
            if self.decks[deck.index()].retire_pending && self.can_retire() {
                self.retire_deck(deck);
            }
        }
    }

    fn retire_deck(&mut self, deck: DeckId) {
        self.deck_mut(deck).set_gain(0.0, 0);
        self.decks[deck.index()].active = false;
        self.statuses[deck.index()]
            .active
            .store(false, Ordering::Relaxed);
        if !self.deck_has_source(deck) {
            self.decks[deck.index()].retire_pending = false;
            return;
        }
        if !self.can_retire() {
            self.decks[deck.index()].retire_pending = true;
            return;
        }
        let source = self.deck_mut(deck).take_source().expect("source checked");
        self.enqueue_retired(source);
        self.decks[deck.index()].retire_pending = false;
    }

    fn enqueue_retired(&mut self, source: Box<dyn Source>) {
        match self.retired.push(source) {
            Ok(()) => {}
            Err(PushError::Full(source)) => {
                if let Some(slot) = self.retired_fallback.iter_mut().find(|slot| slot.is_none()) {
                    *slot = Some(source);
                } else {
                    debug_assert!(false, "retire capacity invariant violated");
                    std::mem::forget(source);
                }
            }
        }
    }

    fn flush_retired_fallback(&mut self) {
        for slot in &mut self.retired_fallback {
            if self.retired.is_full() {
                break;
            }
            let Some(source) = slot.take() else { continue };
            if let Err(PushError::Full(source)) = self.retired.push(source) {
                *slot = Some(source);
                break;
            }
        }
    }

    fn can_retire(&self) -> bool {
        self.retired.slots() > 0 || self.retired_fallback.iter().any(Option::is_none)
    }

    fn active_deck_excluding(&self, excluded: DeckId) -> Option<DeckId> {
        [DeckId::A, DeckId::B]
            .into_iter()
            .find(|deck| *deck != excluded && self.decks[deck.index()].active)
    }

    fn deck_has_source(&self, deck: DeckId) -> bool {
        self.deck(deck).has_source()
    }

    fn deck_source_finished(&self, deck: DeckId) -> bool {
        self.deck(deck).source_is_finished()
    }

    fn deck(&self, deck: DeckId) -> &crate::Deck {
        match deck {
            DeckId::A => self.mixer.deck_a_ref(),
            DeckId::B => self.mixer.deck_b_ref(),
        }
    }

    fn deck_mut(&mut self, deck: DeckId) -> &mut crate::Deck {
        match deck {
            DeckId::A => self.mixer.deck_a(),
            DeckId::B => self.mixer.deck_b(),
        }
    }
}

fn deck_position(deck: DeckId) -> f32 {
    match deck {
        DeckId::A => 0.0,
        DeckId::B => 1.0,
    }
}

/// Factory for the lock-free dual-deck engine.
pub struct Engine;

impl Engine {
    /// Creates a control handle and its audio-callback core, without a master
    /// limiter (output is exactly the mix, for tests and offline renders).
    #[allow(clippy::new_ret_no_self)]
    pub fn new(rate: u32, max_block: usize) -> (EngineHandle, EngineCore) {
        Self::build(rate, max_block, None)
    }

    /// Like [`Engine::new`], with a look-ahead limiter on the master that
    /// keeps output peaks at or below `ceiling_db` dBFS. Its buffers are
    /// allocated here, never on the callback; it adds 2 ms of latency.
    pub fn with_limiter(
        rate: u32,
        max_block: usize,
        ceiling_db: f32,
    ) -> (EngineHandle, EngineCore) {
        let limiter = Limiter::with_settings(
            rate,
            ceiling_db,
            crate::limiter::DEFAULT_LOOKAHEAD_S,
            crate::limiter::DEFAULT_RELEASE_S,
        );
        Self::build(rate, max_block, Some(limiter))
    }

    fn build(rate: u32, max_block: usize, limiter: Option<Limiter>) -> (EngineHandle, EngineCore) {
        let (command_producer, command_consumer) = RingBuffer::new(COMMAND_CAPACITY);
        let (retire_producer, retire_consumer) = RingBuffer::new(RETIRE_CAPACITY);
        let statuses = [Arc::new(DeckStatus::new()), Arc::new(DeckStatus::new())];
        let handle = EngineHandle {
            commands: command_producer,
            retired: retire_consumer,
            statuses: [statuses[0].clone(), statuses[1].clone()],
        };
        let core = EngineCore {
            mixer: Mixer::new(rate, max_block),
            eq: Eq::new(rate),
            commands: command_consumer,
            retired: retire_producer,
            retired_fallback: std::array::from_fn(|_| None),
            statuses: [statuses[0].clone(), statuses[1].clone()],
            decks: [DeckRuntime::default(), DeckRuntime::default()],
            armed: None,
            gapless_pending: None,
            crossfade: None,
            clock: Clock::new(rate.max(1)),
            pause: PauseRuntime::running(),
            limiter,
        };
        (handle, core)
    }
}
