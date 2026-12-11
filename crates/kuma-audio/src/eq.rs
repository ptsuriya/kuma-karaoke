//! Real-time-safe 10-band (octave, ISO centres) post-mix graphic equalizer.
//!
//! Each band is a biquad built from the RBJ Audio EQ Cookbook formulas. All
//! coefficient math uses `f64`; coefficients are stored as `f32` and applied
//! with a transposed direct form II section. The whole chain is a plain value:
//! [`Eq::process`] performs only arithmetic on caller-owned frames, so it does
//! not allocate, lock, or perform I/O. Coefficient recomputation happens once
//! per [`Eq::set_gains`] call (on a `SetEq` command), never per frame.

use std::f64::consts::{SQRT_2, TAU};

/// Number of bands in the fixed chain.
pub const BAND_COUNT: usize = 10;

/// Largest cut or boost of one band, in dB.
pub const MAX_GAIN_DB: f32 = 12.0;

/// Center/corner frequency (Hz) of each band, low to high: the ISO octave
/// centres. The UI draws its response curve from the same numbers
/// (`apps/desktop/ui/src/eq.ts`), so keep the two in step.
const BAND_FREQ: [f64; BAND_COUNT] = [
    31.5, 63.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

/// One octave wide.
const OCTAVE_Q: f64 = 1.41;

#[derive(Clone, Copy)]
enum BandKind {
    LowShelf,
    Peaking(f64),
    HighShelf,
}

const BAND_KIND: [BandKind; BAND_COUNT] = [
    BandKind::LowShelf,
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::Peaking(OCTAVE_Q),
    BandKind::HighShelf,
];

/// Normalized biquad coefficients (`a0` folded into the others).
#[derive(Clone, Copy, Debug)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
}

impl Biquad {
    fn normalize(b0: f64, b1: f64, b2: f64, a0: f64, a1: f64, a2: f64) -> Self {
        let inv = 1.0 / a0;
        Self {
            b0: (b0 * inv) as f32,
            b1: (b1 * inv) as f32,
            b2: (b2 * inv) as f32,
            a1: (a1 * inv) as f32,
            a2: (a2 * inv) as f32,
        }
    }

    fn peaking(sample_rate: f64, freq: f64, q: f64, gain_db: f64) -> Self {
        let a = 10.0_f64.powf(gain_db / 40.0);
        let w0 = TAU * freq / sample_rate;
        let cos = w0.cos();
        let alpha = w0.sin() / (2.0 * q);
        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * cos;
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * cos;
        let a2 = 1.0 - alpha / a;
        Self::normalize(b0, b1, b2, a0, a1, a2)
    }

    fn low_shelf(sample_rate: f64, freq: f64, gain_db: f64) -> Self {
        let a = 10.0_f64.powf(gain_db / 40.0);
        let w0 = TAU * freq / sample_rate;
        let cos = w0.cos();
        let alpha = w0.sin() / 2.0 * SQRT_2;
        let ax2 = 2.0 * a.sqrt() * alpha;
        let b0 = a * ((a + 1.0) - (a - 1.0) * cos + ax2);
        let b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cos);
        let b2 = a * ((a + 1.0) - (a - 1.0) * cos - ax2);
        let a0 = (a + 1.0) + (a - 1.0) * cos + ax2;
        let a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cos);
        let a2 = (a + 1.0) + (a - 1.0) * cos - ax2;
        Self::normalize(b0, b1, b2, a0, a1, a2)
    }

    fn high_shelf(sample_rate: f64, freq: f64, gain_db: f64) -> Self {
        let a = 10.0_f64.powf(gain_db / 40.0);
        let w0 = TAU * freq / sample_rate;
        let cos = w0.cos();
        let alpha = w0.sin() / 2.0 * SQRT_2;
        let ax2 = 2.0 * a.sqrt() * alpha;
        let b0 = a * ((a + 1.0) + (a - 1.0) * cos + ax2);
        let b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cos);
        let b2 = a * ((a + 1.0) + (a - 1.0) * cos - ax2);
        let a0 = (a + 1.0) - (a - 1.0) * cos + ax2;
        let a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cos);
        let a2 = (a + 1.0) - (a - 1.0) * cos - ax2;
        Self::normalize(b0, b1, b2, a0, a1, a2)
    }

    #[inline]
    fn process(&self, state: &mut [f32; 2], x: f32) -> f32 {
        let y = self.b0 * x + state[0];
        state[0] = self.b1 * x - self.a1 * y + state[1];
        state[1] = self.b2 * x - self.a2 * y;
        y
    }
}

/// A fixed 10-band stereo EQ stage.
pub struct Eq {
    sample_rate: f64,
    bands: [Biquad; BAND_COUNT],
    /// `state[band][channel]` holds that biquad's two delay elements.
    state: [[[f32; 2]; 2]; BAND_COUNT],
}

impl Eq {
    /// Creates an EQ at 0 dB on every band (an exact pass-through).
    pub fn new(sample_rate: u32) -> Self {
        let mut eq = Self {
            sample_rate: f64::from(sample_rate.max(1)),
            bands: [Biquad {
                b0: 1.0,
                b1: 0.0,
                b2: 0.0,
                a1: 0.0,
                a2: 0.0,
            }; BAND_COUNT],
            state: [[[0.0; 2]; 2]; BAND_COUNT],
        };
        eq.set_gains([0.0; BAND_COUNT]);
        eq
    }

    /// Recomputes every band's coefficients from `gains_db` (clamped to
    /// `±MAX_GAIN_DB`). Filter delay state is kept, so a live change does not click.
    pub fn set_gains(&mut self, gains_db: [f32; BAND_COUNT]) {
        for (index, &gain) in gains_db.iter().enumerate() {
            let gain_db = if gain.is_finite() {
                f64::from(gain.clamp(-MAX_GAIN_DB, MAX_GAIN_DB))
            } else {
                0.0
            };
            let freq = BAND_FREQ[index].min(self.sample_rate * 0.49).max(1.0);
            self.bands[index] = match BAND_KIND[index] {
                BandKind::LowShelf => Biquad::low_shelf(self.sample_rate, freq, gain_db),
                BandKind::Peaking(q) => Biquad::peaking(self.sample_rate, freq, q, gain_db),
                BandKind::HighShelf => Biquad::high_shelf(self.sample_rate, freq, gain_db),
            };
        }
    }

    /// Applies the whole band chain to one interleaved stereo frame.
    #[inline]
    pub fn process(&mut self, frame: &mut [f32]) {
        let mut left = frame[0];
        let mut right = frame[1];
        for band in 0..BAND_COUNT {
            let coeffs = self.bands[band];
            left = coeffs.process(&mut self.state[band][0], left);
            right = coeffs.process(&mut self.state[band][1], right);
        }
        frame[0] = left;
        frame[1] = right;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zero_gain_is_an_exact_pass_through() {
        let mut eq = Eq::new(48_000);
        let mut frame = [0.5, -0.25];
        for _ in 0..64 {
            eq.process(&mut frame);
        }
        assert_eq!(frame, [0.5, -0.25]);
    }

    /// Feeds a constant DC input and returns the settled output.
    fn dc_response(mut eq: Eq, iterations: usize) -> f32 {
        let mut out = 0.0;
        for _ in 0..iterations {
            let mut frame = [1.0_f32, 1.0];
            eq.process(&mut frame);
            out = frame[0];
        }
        out
    }

    #[test]
    fn low_shelf_boost_raises_dc_gain_by_the_requested_db() {
        let mut eq = Eq::new(48_000);
        let mut gains = [0.0; BAND_COUNT];
        gains[0] = 8.0;
        eq.set_gains(gains);

        // A +8 dB shelf has a DC gain of 10^(8/20) ~= 2.5119.
        let gain = dc_response(eq, 48_000);
        assert!((gain - 2.5119).abs() < 0.05, "DC gain was {gain}");
    }

    #[test]
    fn gains_are_clamped_to_the_documented_range() {
        let mut clamped = Eq::new(48_000);
        let mut wild = [0.0; BAND_COUNT];
        wild[0] = 40.0;
        wild[1] = -40.0;
        clamped.set_gains(wild);
        let mut edge = [0.0; BAND_COUNT];
        edge[0] = MAX_GAIN_DB;
        edge[1] = -MAX_GAIN_DB;
        let mut bounded = Eq::new(48_000);
        bounded.set_gains(edge);

        let a = dc_response(clamped, 4_800);
        let b = dc_response(bounded, 4_800);
        assert!((a - b).abs() < 1e-4);
    }

    /// RMS gain, in dB, of a sine at `freq` through `eq` once it has settled.
    fn tone_gain_db(mut eq: Eq, freq: f64) -> f64 {
        let rate = 48_000.0;
        let (mut sum_in, mut sum_out) = (0.0_f64, 0.0_f64);
        for n in 0..96_000 {
            let x = (TAU * freq * f64::from(n) / rate).sin() as f32 * 0.25;
            let mut frame = [x, x];
            eq.process(&mut frame);
            if n >= 48_000 {
                sum_in += f64::from(x) * f64::from(x);
                sum_out += f64::from(frame[0]) * f64::from(frame[0]);
            }
        }
        10.0 * (sum_out / sum_in).log10()
    }

    #[test]
    fn a_middle_band_boosts_its_own_octave_and_leaves_far_ones_alone() {
        let mut gains = [0.0; BAND_COUNT];
        gains[5] = 9.0; // 1 kHz
        let mut eq = Eq::new(48_000);
        eq.set_gains(gains);
        let at_centre = tone_gain_db(eq, 1000.0);
        assert!((at_centre - 9.0).abs() < 0.3, "1 kHz gain was {at_centre} dB");
        let mut eq = Eq::new(48_000);
        eq.set_gains(gains);
        let far = tone_gain_db(eq, 63.0);
        assert!(far.abs() < 0.3, "63 Hz moved by {far} dB");
    }
}
