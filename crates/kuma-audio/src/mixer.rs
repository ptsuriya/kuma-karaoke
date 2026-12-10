//! Two-deck mixer with smoothed gain and crossfade ramps.

use std::f32::consts::FRAC_PI_2;

use crate::source::Source;

/// Interpolation law used by a gain or crossfade ramp.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Curve {
    /// Straight amplitude interpolation.
    Linear,
    /// Cosine/sine interpolation that preserves summed power across a crossfade.
    EqualPower,
}

#[derive(Clone, Copy, Debug)]
struct GainRamp {
    current: f32,
    start: f32,
    target: f32,
    t: f32,
    dt: f32,
    active: bool,
    curve: Curve,
}

impl GainRamp {
    fn new(value: f32, curve: Curve) -> Self {
        Self {
            current: value,
            start: value,
            target: value,
            t: 1.0,
            dt: 0.0,
            active: false,
            curve,
        }
    }

    fn current(&self) -> f32 {
        self.current
    }

    fn set_curve(&mut self, curve: Curve) {
        if self.curve != curve {
            self.curve = curve;
            if self.active {
                let remaining = ((1.0 - self.t) / self.dt).ceil() as u32;
                self.set_target(self.target, remaining.max(1));
            }
        }
    }

    fn set_target(&mut self, target: f32, frames: u32) {
        let target = target.max(0.0);
        if frames == 0 || (target - self.current).abs() <= f32::EPSILON {
            self.current = target;
            self.start = target;
            self.target = target;
            self.t = 1.0;
            self.dt = 0.0;
            self.active = false;
            return;
        }
        self.start = self.current;
        self.target = target;
        self.t = 0.0;
        self.dt = 1.0 / frames as f32;
        self.active = true;
    }

    fn next(&mut self) -> f32 {
        if !self.active {
            return self.current;
        }
        let t = self.t;
        let value = match self.curve {
            Curve::Linear => self.start + (self.target - self.start) * t,
            Curve::EqualPower => {
                let angle = FRAC_PI_2 * t;
                self.start * angle.cos() + self.target * angle.sin()
            }
        };
        let next_t = t + self.dt;
        if next_t >= 1.0 {
            self.current = self.target;
            self.active = false;
            self.t = 1.0;
            self.target
        } else {
            self.current = value;
            self.t = next_t;
            value
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct Crossfade {
    position: f32,
    start: f32,
    target: f32,
    t: f32,
    dt: f32,
    active: bool,
    curve: Curve,
}

impl Crossfade {
    fn new() -> Self {
        Self {
            position: 0.0,
            start: 0.0,
            target: 0.0,
            t: 1.0,
            dt: 0.0,
            active: false,
            curve: Curve::Linear,
        }
    }

    fn position(&self) -> f32 {
        self.position
    }

    fn set_curve(&mut self, curve: Curve) {
        self.curve = curve;
    }

    fn set_position(&mut self, position: f32, frames: u32) {
        let position = position.clamp(0.0, 1.0);
        if frames == 0 || (position - self.position).abs() <= f32::EPSILON {
            self.position = position;
            self.start = position;
            self.target = position;
            self.t = 1.0;
            self.dt = 0.0;
            self.active = false;
            return;
        }
        self.start = self.position;
        self.target = position;
        self.t = 0.0;
        self.dt = 1.0 / frames as f32;
        self.active = true;
    }

    fn next_weights(&mut self) -> (f32, f32) {
        let mut position = if self.active {
            self.start + (self.target - self.start) * self.t
        } else {
            self.position
        };
        if self.active {
            let next_t = self.t + self.dt;
            if next_t >= 1.0 {
                position = self.target;
                self.position = self.target;
                self.active = false;
                self.t = 1.0;
            } else {
                self.position = position;
                self.t = next_t;
            }
        }
        match self.curve {
            Curve::Linear => (1.0 - position, position),
            Curve::EqualPower => {
                let angle = FRAC_PI_2 * position;
                (angle.cos(), angle.sin())
            }
        }
    }
}

/// One mixer deck: an optional source plus two smoothed gain stages, the
/// fader gain (starts, stops, fades) and a trim (loudness matching).
pub struct Deck {
    source: Option<Box<dyn Source>>,
    gain: GainRamp,
    trim: GainRamp,
}

impl Deck {
    fn new() -> Self {
        Self {
            source: None,
            gain: GainRamp::new(1.0, Curve::Linear),
            trim: GainRamp::new(1.0, Curve::Linear),
        }
    }

    /// Installs a source. Allocation happens here, never in the render path.
    pub fn set_source<S>(&mut self, source: S)
    where
        S: Source + 'static,
    {
        self.source = Some(Box::new(source));
    }

    pub(crate) fn install_source(&mut self, source: Box<dyn Source>) {
        debug_assert!(self.source.is_none());
        self.source = Some(source);
    }

    pub(crate) fn has_source(&self) -> bool {
        self.source.is_some()
    }

    pub(crate) fn source_is_finished(&self) -> bool {
        self.source
            .as_ref()
            .is_some_and(|source| source.is_finished())
    }

    fn should_render(&self) -> bool {
        self.gain.active || self.gain.current() > f32::EPSILON
    }

    /// Removes the current source, dropping it in place.
    ///
    /// Call this only from a non-real-time thread (e.g. a control thread
    /// reacting to a deck-finished event). Dropping a `Box<dyn Source>` can
    /// deallocate, so calling this from inside the audio callback (from
    /// [`Mixer::process`] or anything it calls) would violate the
    /// no-alloc/no-lock/no-I-O rule for that thread. If a future deck
    /// lifecycle needs to clear a source from the callback itself, use
    /// [`Deck::take_source`] instead and hand the box to a non-real-time
    /// cleanup thread (e.g. over an `rtrb` channel) rather than dropping it
    /// here.
    pub fn clear_source(&mut self) {
        self.source = None;
    }

    /// Takes the current source out without dropping it, so the caller can
    /// dispose of it off the real-time thread. Safe to call from the audio
    /// callback itself, since it performs no allocation, lock, or I/O - it
    /// only moves an existing `Box` out of `self.source`.
    pub fn take_source(&mut self) -> Option<Box<dyn Source>> {
        self.source.take()
    }

    /// Sets the deck gain, ramping over `ramp_frames` samples.
    pub fn set_gain(&mut self, gain: f32, ramp_frames: u32) {
        self.gain.set_target(gain, ramp_frames);
    }

    /// Current deck gain.
    pub fn gain(&self) -> f32 {
        self.gain.current()
    }

    /// Sets the deck trim (a loudness-matching gain applied on top of the
    /// fader gain), ramping over `ramp_frames` samples.
    pub fn set_trim(&mut self, trim: f32, ramp_frames: u32) {
        let trim = if trim.is_finite() { trim } else { 1.0 };
        self.trim.set_target(trim, ramp_frames);
    }

    /// Current deck trim.
    pub fn trim(&self) -> f32 {
        self.trim.current()
    }

    /// Selects the interpolation law for future deck gain ramps.
    pub fn set_gain_curve(&mut self, curve: Curve) {
        self.gain.set_curve(curve);
    }
}

impl Default for Deck {
    fn default() -> Self {
        Self::new()
    }
}

/// A two-deck stereo mixer with per-deck gain, master gain, and a crossfader.
///
/// All buffers are allocated in [`Mixer::new`]. [`Mixer::process`] only performs
/// arithmetic on caller-owned slices and internal scratch buffers: it does not
/// allocate, lock, or perform I/O.
pub struct Mixer {
    sample_rate: u32,
    deck_a: Deck,
    deck_b: Deck,
    master: GainRamp,
    crossfade: Crossfade,
    /// Interleaved stereo scratch, one per deck, each sized `max_block_frames * 2`.
    scratch: [Vec<f32>; 2],
    max_block_frames: usize,
}

impl Mixer {
    /// Creates a mixer with scratch buffers sized for `max_block_frames`
    /// stereo frames.
    pub fn new(sample_rate: u32, max_block_frames: usize) -> Self {
        let sample_rate = sample_rate.max(1);
        let max_block_frames = max_block_frames.max(1);
        Self {
            sample_rate,
            deck_a: Deck::new(),
            deck_b: Deck::new(),
            master: GainRamp::new(1.0, Curve::Linear),
            crossfade: Crossfade::new(),
            scratch: [
                vec![0.0; max_block_frames * 2],
                vec![0.0; max_block_frames * 2],
            ],
            max_block_frames,
        }
    }

    /// Configured sample rate.
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Largest block rendered without splitting.
    pub fn max_block_frames(&self) -> usize {
        self.max_block_frames
    }

    /// Mutable access to deck A.
    pub fn deck_a(&mut self) -> &mut Deck {
        &mut self.deck_a
    }

    pub(crate) fn deck_a_ref(&self) -> &Deck {
        &self.deck_a
    }

    /// Mutable access to deck B.
    pub fn deck_b(&mut self) -> &mut Deck {
        &mut self.deck_b
    }

    pub(crate) fn deck_b_ref(&self) -> &Deck {
        &self.deck_b
    }

    /// Sets master gain, ramping over `ramp_frames` samples.
    pub fn set_master_gain(&mut self, gain: f32, ramp_frames: u32) {
        self.master.set_target(gain, ramp_frames);
    }

    /// Current master gain.
    pub fn master_gain(&self) -> f32 {
        self.master.current()
    }

    /// Selects the interpolation law for future master gain ramps.
    pub fn set_master_gain_curve(&mut self, curve: Curve) {
        self.master.set_curve(curve);
    }

    /// Sets crossfader position in `0.0..=1.0`, where 0 is deck A and 1 is deck B.
    pub fn set_crossfade(&mut self, position: f32, ramp_frames: u32) {
        self.crossfade.set_position(position, ramp_frames);
    }

    /// Current crossfader position.
    pub fn crossfade_position(&self) -> f32 {
        self.crossfade.position()
    }

    /// Selects linear or equal-power crossfade weights.
    pub fn set_crossfade_curve(&mut self, curve: Curve) {
        self.crossfade.set_curve(curve);
    }

    /// Renders interleaved stereo samples into `out`. If `out.len()` is odd,
    /// the trailing sample is zeroed and left unrendered (never passed to
    /// [`Source::render`] as a fractional frame); advances all gain and
    /// crossfade ramps by `out.len() / 2` frames.
    pub fn process(&mut self, out: &mut [f32]) {
        let usable = out.len() - (out.len() % 2);
        if usable < out.len() {
            out[usable] = 0.0;
        }
        let mut offset = 0;
        while offset < usable {
            let frames = ((usable - offset) / 2).min(self.max_block_frames);
            let len = frames * 2;
            self.process_chunk(&mut out[offset..offset + len], frames);
            offset += len;
        }
    }

    fn process_chunk(&mut self, out: &mut [f32], frames: usize) {
        let len = frames * 2;
        {
            let should_render = self.deck_a.should_render();
            let source = &mut self.deck_a.source;
            let buffer = &mut self.scratch[0][..len];
            if should_render {
                match source {
                    Some(source) => source.render(buffer, frames),
                    None => buffer.fill(0.0),
                }
            } else {
                buffer.fill(0.0);
            }
        }
        {
            let should_render = self.deck_b.should_render();
            let source = &mut self.deck_b.source;
            let buffer = &mut self.scratch[1][..len];
            if should_render {
                match source {
                    Some(source) => source.render(buffer, frames),
                    None => buffer.fill(0.0),
                }
            } else {
                buffer.fill(0.0);
            }
        }

        let Mixer {
            deck_a,
            deck_b,
            master,
            crossfade,
            scratch,
            ..
        } = self;
        let a = &scratch[0][..len];
        let b = &scratch[1][..len];
        for frame in 0..frames {
            let (gain_a, gain_b) = crossfade.next_weights();
            let deck_a_gain = deck_a.gain.next() * deck_a.trim.next();
            let deck_b_gain = deck_b.gain.next() * deck_b.trim.next();
            let master_gain = master.next();
            for channel in 0..2 {
                let index = frame * 2 + channel;
                out[index] = (a[index] * deck_a_gain * gain_a + b[index] * deck_b_gain * gain_b)
                    * master_gain;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    const SAMPLE_RATE: u32 = 48_000;
    /// A full-scale step of 0.01 is about -40 dBFS, below the discontinuity
    /// that produces an audible click. A 512-sample ramp at 48 kHz moves at
    /// most `pi/2 / 512` (~0.0031) per sample for the equal-power curve, so
    /// the threshold leaves roughly 3x headroom while still catching real
    /// discontinuities.
    const CLICK_STEP_THRESHOLD: f32 = 0.01;

    struct Constant(f32);

    impl Source for Constant {
        fn render(&mut self, out: &mut [f32], frames: usize) {
            out[..frames * 2].fill(self.0);
        }
    }

    struct Sine {
        phase: f32,
        step: f32,
    }

    impl Sine {
        fn new(frequency: f32, sample_rate: u32) -> Self {
            Self {
                phase: 0.0,
                step: TAU * frequency / sample_rate as f32,
            }
        }
    }

    impl Source for Sine {
        fn render(&mut self, out: &mut [f32], frames: usize) {
            for frame in 0..frames {
                let value = self.phase.sin();
                out[frame * 2] = value;
                out[frame * 2 + 1] = value;
                self.phase += self.step;
                if self.phase >= TAU {
                    self.phase -= TAU;
                }
            }
        }
    }

    /// Largest step between same-channel samples in consecutive frames of an
    /// interleaved stereo buffer (skips the intra-frame L/R pair).
    #[allow(clippy::chunks_exact_to_as_chunks)]
    fn max_adjacent_step(interleaved: &[f32]) -> f32 {
        interleaved
            .chunks_exact(2)
            .map(|frame| frame[0])
            .collect::<Vec<_>>()
            .windows(2)
            .map(|pair| (pair[1] - pair[0]).abs())
            .fold(0.0, f32::max)
    }

    #[test]
    #[allow(clippy::chunks_exact_to_as_chunks)]
    fn equal_power_crossfade_holds_output_power_within_half_db() {
        const FADE_FRAMES: usize = 48_000;
        const WINDOW_FRAMES: usize = 4_800;

        let mut mixer = Mixer::new(SAMPLE_RATE, 4_096);
        mixer.deck_a().set_source(Sine::new(440.0, SAMPLE_RATE));
        mixer.deck_b().set_source(Sine::new(660.0, SAMPLE_RATE));
        mixer.deck_a().set_gain(1.0, 0);
        mixer.deck_b().set_gain(1.0, 0);
        mixer.set_master_gain(1.0, 0);
        mixer.set_crossfade_curve(Curve::EqualPower);
        mixer.set_crossfade(1.0, FADE_FRAMES as u32);

        let mut output = vec![0.0; FADE_FRAMES * 2];
        mixer.process(&mut output);

        let mut min_rms = f32::INFINITY;
        let mut max_rms: f32 = 0.0;
        for window in output.chunks_exact(WINDOW_FRAMES * 2) {
            let mean_square =
                window.iter().map(|sample| sample * sample).sum::<f32>() / window.len() as f32;
            let rms = mean_square.sqrt();
            min_rms = min_rms.min(rms);
            max_rms = max_rms.max(rms);
        }

        assert!(min_rms > 0.0, "fade produced a silent window");
        let variation_db = 20.0 * (max_rms / min_rms).log10();
        assert!(
            variation_db <= 0.5,
            "equal-power fade varied by {variation_db} dB"
        );
    }

    #[test]
    fn gain_and_crossfade_ramps_are_click_free() {
        const RAMP_FRAMES: usize = 512;

        let mut largest_step: f32 = 0.0;

        for curve in [Curve::Linear, Curve::EqualPower] {
            let mut mixer = Mixer::new(SAMPLE_RATE, 64);
            mixer.deck_a().set_source(Constant(1.0));
            mixer.deck_a().set_gain_curve(curve);
            mixer.deck_a().set_gain(0.0, 0);
            mixer.deck_a().set_gain(1.0, RAMP_FRAMES as u32);

            let mut output = vec![0.0; RAMP_FRAMES * 2];
            mixer.process(&mut output);
            largest_step = largest_step.max(max_adjacent_step(&output));

            let mut mixer = Mixer::new(SAMPLE_RATE, 64);
            mixer.deck_a().set_source(Constant(1.0));
            mixer.deck_a().set_gain(1.0, 0);
            mixer.set_master_gain_curve(curve);
            mixer.set_master_gain(0.0, 0);
            mixer.set_master_gain(1.0, RAMP_FRAMES as u32);

            let mut output = vec![0.0; RAMP_FRAMES * 2];
            mixer.process(&mut output);
            largest_step = largest_step.max(max_adjacent_step(&output));

            let mut mixer = Mixer::new(SAMPLE_RATE, 64);
            mixer.deck_a().set_source(Constant(1.0));
            mixer.deck_b().set_source(Constant(0.0));
            mixer.deck_a().set_gain(1.0, 0);
            mixer.deck_b().set_gain(1.0, 0);
            mixer.set_master_gain(1.0, 0);
            mixer.set_crossfade_curve(curve);
            mixer.set_crossfade(1.0, RAMP_FRAMES as u32);

            let mut output = vec![0.0; RAMP_FRAMES * 2];
            mixer.process(&mut output);
            largest_step = largest_step.max(max_adjacent_step(&output));
        }

        assert!(
            largest_step < CLICK_STEP_THRESHOLD,
            "largest adjacent sample step was {largest_step}, threshold is {CLICK_STEP_THRESHOLD}"
        );
    }

    #[test]
    fn process_terminates_on_an_odd_length_buffer() {
        // Regression: an odd-length `out` used to leave `usable` behind
        // `out.len()` by one, so `offset` never reached `out.len()` and the
        // loop never terminated (a release-build audio-thread hang; the
        // original code only caught this via a debug_assert).
        let mut mixer = Mixer::new(SAMPLE_RATE, 64);
        mixer.deck_a().set_source(Constant(1.0));
        mixer.deck_a().set_gain(1.0, 0);

        let mut output = vec![-1.0; 7];
        mixer.process(&mut output);

        assert_eq!(&output[..6], &[1.0; 6], "every full frame should render");
        assert_eq!(output[6], 0.0, "the trailing unpaired sample is zeroed");
    }
}
