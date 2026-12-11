use assert_no_alloc::assert_no_alloc;
#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;

use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};

use kuma_audio::{Command, Curve, DeckId, Engine, Limiter, Mixer, Source};

#[cfg(debug_assertions)]
#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

struct Constant(f32);

impl Source for Constant {
    fn render(&mut self, out: &mut [f32], frames: usize) {
        out[..frames * 2].fill(self.0);
    }
}

#[test]
fn process_does_not_allocate() {
    let mut mixer = Mixer::new(48_000, 128);
    mixer.deck_a().set_source(Constant(0.25));
    mixer.deck_b().set_source(Constant(0.5));
    mixer.deck_a().set_gain_curve(Curve::EqualPower);
    mixer.deck_a().set_gain(0.8, 32);
    mixer.deck_b().set_gain(0.6, 32);
    mixer.set_master_gain(0.9, 32);
    mixer.set_crossfade_curve(Curve::EqualPower);
    mixer.set_crossfade(0.75, 64);

    let mut output = vec![0.0; 96 * 2];
    assert_no_alloc(|| {
        for _ in 0..8 {
            mixer.process(&mut output);
        }
    });
}

struct FinishedAfter {
    value: f32,
    remaining: usize,
}

impl Source for FinishedAfter {
    fn render(&mut self, out: &mut [f32], frames: usize) {
        let rendered = frames.min(self.remaining);
        out[..rendered * 2].fill(self.value);
        out[rendered * 2..frames * 2].fill(0.0);
        self.remaining -= rendered;
    }

    fn is_finished(&self) -> bool {
        self.remaining == 0
    }
}

#[test]
fn engine_gapless_start_is_on_the_next_frame() {
    let (mut handle, mut core) = Engine::new(48_000, 8);
    handle
        .send(Command::Load {
            deck: DeckId::A,
            source: Box::new(FinishedAfter {
                value: 1.0,
                remaining: 1,
            }),
            generation: 1,
        })
        .unwrap();
    handle
        .send(Command::Start {
            deck: DeckId::A,
            fade_in_frames: 0,
        })
        .unwrap();
    handle
        .send(Command::Load {
            deck: DeckId::B,
            source: Box::new(FinishedAfter {
                value: 2.0,
                remaining: 2,
            }),
            generation: 2,
        })
        .unwrap();
    handle
        .send(Command::ArmOnFinish { deck: DeckId::B })
        .unwrap();

    let mut output = [0.0; 6];
    core.process(&mut output);

    assert_eq!(output, [1.0, 1.0, 2.0, 2.0, 2.0, 2.0]);
}

struct DropProbe(Arc<AtomicUsize>);

impl Source for DropProbe {
    fn render(&mut self, out: &mut [f32], frames: usize) {
        out[..frames * 2].fill(0.0);
    }
}

impl Drop for DropProbe {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::Relaxed);
    }
}

#[test]
fn engine_retires_sources_until_control_collects_garbage() {
    let drops = Arc::new(AtomicUsize::new(0));
    let (mut handle, mut core) = Engine::new(48_000, 8);
    handle
        .send(Command::Load {
            deck: DeckId::A,
            source: Box::new(DropProbe(drops.clone())),
            generation: 1,
        })
        .unwrap();
    handle
        .send(Command::Start {
            deck: DeckId::A,
            fade_in_frames: 0,
        })
        .unwrap();
    core.process(&mut [0.0; 2]);
    handle
        .send(Command::Stop {
            deck: DeckId::A,
            fade_out_frames: 0,
        })
        .unwrap();
    core.process(&mut [0.0; 2]);

    assert_eq!(drops.load(Ordering::Relaxed), 0);
    handle.collect_garbage();
    assert_eq!(drops.load(Ordering::Relaxed), 1);
}

#[test]
fn engine_process_drains_commands_without_allocating() {
    let (mut handle, mut core) = Engine::new(48_000, 8);
    handle
        .send(Command::Load {
            deck: DeckId::A,
            source: Box::new(Constant(0.25)),
            generation: 1,
        })
        .unwrap();
    handle
        .send(Command::Start {
            deck: DeckId::A,
            fade_in_frames: 8,
        })
        .unwrap();
    handle
        .send(Command::SetMaster {
            gain: 0.75,
            frames: 8,
        })
        .unwrap();
    let mut output = [0.0; 16];

    assert_no_alloc(|| core.process(&mut output));
}

#[test]
fn engine_set_eq_recomputes_coefficients_without_allocating() {
    let (mut handle, mut core) = Engine::new(48_000, 8);
    handle
        .send(Command::Load {
            deck: DeckId::A,
            source: Box::new(Constant(0.25)),
            generation: 1,
        })
        .unwrap();
    handle
        .send(Command::Start {
            deck: DeckId::A,
            fade_in_frames: 0,
        })
        .unwrap();
    let mut output = [0.0; 16];

    assert_no_alloc(|| {
        handle
            .send(Command::SetEq([4.0, -3.0, 0.0, 2.0, 8.0, -6.0, 12.0, 1.0, -12.0, 3.0]))
            .unwrap();
        core.process(&mut output);
    });
}

#[test]
fn engine_pause_freezes_position_and_resumes_in_place() {
    let (mut handle, mut core) = Engine::new(48_000, 8);
    handle
        .send(Command::Load {
            deck: DeckId::A,
            source: Box::new(Constant(0.5)),
            generation: 1,
        })
        .unwrap();
    handle
        .send(Command::Start {
            deck: DeckId::A,
            fade_in_frames: 0,
        })
        .unwrap();
    let mut output = [0.0; 8];
    core.process(&mut output);
    assert_eq!(handle.status(DeckId::A).frames.load(Ordering::Relaxed), 4);

    // A four-frame fade to silence, then nothing moves.
    handle
        .send(Command::SetPaused {
            paused: true,
            fade_frames: 4,
        })
        .unwrap();
    assert_no_alloc(|| core.process(&mut output));
    assert_eq!(output, [0.5, 0.5, 0.375, 0.375, 0.25, 0.25, 0.125, 0.125]);
    let paused_at = handle.status(DeckId::A).frames.load(Ordering::Relaxed);
    assert_eq!(paused_at, 8);
    for _ in 0..10 {
        core.process(&mut output);
        assert_eq!(output, [0.0; 8]);
    }
    assert_eq!(handle.status(DeckId::A).frames.load(Ordering::Relaxed), paused_at);

    // Resume without a fade: full level straight away, position continues.
    handle
        .send(Command::SetPaused {
            paused: false,
            fade_frames: 0,
        })
        .unwrap();
    core.process(&mut output);
    assert_eq!(output, [0.5; 8]);
    assert_eq!(handle.status(DeckId::A).frames.load(Ordering::Relaxed), paused_at + 4);
}

/// A full-scale square wave: every sample is a peak.
struct Square {
    amplitude: f32,
    phase: usize,
}

impl Source for Square {
    fn render(&mut self, out: &mut [f32], frames: usize) {
        for frame in out[..frames * 2].chunks_exact_mut(2) {
            let value = if (self.phase / 50) % 2 == 0 {
                self.amplitude
            } else {
                -self.amplitude
            };
            frame.fill(value);
            self.phase += 1;
        }
    }
}

#[test]
fn limiter_holds_minus_one_dbfs_without_allocating() {
    let mut limiter = Limiter::new(48_000);
    let ceiling = 10.0_f32.powf(-1.0 / 20.0);
    let mut source = Square {
        amplitude: 3.0,
        phase: 0,
    };
    let mut output = vec![0.0; 512 * 2];
    let mut peak = 0.0_f32;
    assert_no_alloc(|| {
        for _ in 0..100 {
            source.render(&mut output, 512);
            limiter.process(&mut output);
            for sample in &output {
                peak = peak.max(sample.abs());
            }
        }
    });
    assert!(peak <= ceiling, "peak {peak} above -1 dBFS ({ceiling})");
    assert!(peak > 0.85, "limited signal should sit near the ceiling: {peak}");
}

#[test]
fn engine_with_limiter_and_trim_boost_stays_below_ceiling_without_allocating() {
    let ceiling = 10.0_f32.powf(-1.0 / 20.0);
    let (mut handle, mut core) = Engine::with_limiter(48_000, 128, -1.0);
    handle
        .send(Command::Load {
            deck: DeckId::A,
            source: Box::new(Square {
                amplitude: 0.7,
                phase: 0,
            }),
            generation: 1,
        })
        .unwrap();
    // +12 dB of loudness boost on an already loud deck.
    handle
        .send(Command::SetTrim {
            deck: DeckId::A,
            gain: 4.0,
            frames: 0,
        })
        .unwrap();
    handle
        .send(Command::Start {
            deck: DeckId::A,
            fade_in_frames: 0,
        })
        .unwrap();
    let mut output = vec![0.0; 128 * 2];
    let mut peak = 0.0_f32;
    assert_no_alloc(|| {
        for block in 0..400 {
            if block == 200 {
                handle
                    .send(Command::SetTrim {
                        deck: DeckId::A,
                        gain: 1.0,
                        frames: 4_800,
                    })
                    .unwrap();
            }
            core.process(&mut output);
            for sample in &output {
                peak = peak.max(sample.abs());
            }
        }
    });
    assert!(peak <= ceiling, "peak {peak} above -1 dBFS ({ceiling})");
}

#[test]
fn engine_load_resets_trim() {
    let (mut handle, mut core) = Engine::new(48_000, 8);
    for generation in 1..=2 {
        handle
            .send(Command::Load {
                deck: DeckId::A,
                source: Box::new(Constant(0.25)),
                generation,
            })
            .unwrap();
        if generation == 1 {
            handle
                .send(Command::SetTrim {
                    deck: DeckId::A,
                    gain: 2.0,
                    frames: 0,
                })
                .unwrap();
        }
        handle
            .send(Command::Start {
                deck: DeckId::A,
                fade_in_frames: 0,
            })
            .unwrap();
        let mut output = [0.0; 4];
        core.process(&mut output);
        let expected = if generation == 1 { 0.5 } else { 0.25 };
        assert_eq!(output, [expected; 4]);
        handle.collect_garbage();
    }
}
