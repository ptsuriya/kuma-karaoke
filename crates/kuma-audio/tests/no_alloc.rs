use assert_no_alloc::assert_no_alloc;
#[cfg(debug_assertions)]
use assert_no_alloc::AllocDisabler;

use kuma_audio::{Curve, Mixer, Source};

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
