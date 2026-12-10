//! Short look-ahead peak limiter for the master bus.
//!
//! Loudness matching can raise a quiet song by several dB, so the master needs
//! a safety stage that keeps every sample at or below the ceiling without
//! audible clipping. The limiter delays the signal by `lookahead - 1` frames
//! and, for each frame, finds the smallest gain the next `lookahead` frames
//! need (a sliding minimum), smooths it with a box filter of the same length
//! (so the gain glides down before a peak instead of jumping), and releases
//! slowly with a one-pole filter. Every stage can only lower the gain below
//! what the delayed frame requires, so the ceiling holds; a final clamp covers
//! floating-point rounding.
//!
//! All buffers are allocated in [`Limiter::new`]. [`Limiter::process_frame`]
//! performs no allocation, locking, I/O, or logging.

/// Default look-ahead, in seconds (2 ms).
pub const DEFAULT_LOOKAHEAD_S: f32 = 0.002;
/// Default release time constant, in seconds.
pub const DEFAULT_RELEASE_S: f32 = 0.12;
/// Default ceiling, in dBFS.
pub const DEFAULT_CEILING_DB: f32 = -1.0;

/// Stereo-linked look-ahead peak limiter.
pub struct Limiter {
    ceiling: f32,
    lookahead: usize,
    /// Interleaved stereo delay ring, `lookahead` frames long.
    delay: Vec<f32>,
    delay_pos: usize,
    /// Monotonic deque (ring of capacity `lookahead`) for the sliding minimum.
    min_values: Vec<f32>,
    min_index: Vec<u64>,
    min_head: usize,
    min_len: usize,
    /// Box filter over the sliding minimum.
    box_values: Vec<f32>,
    box_pos: usize,
    box_sum: f64,
    gain: f32,
    release: f32,
    frame: u64,
}

impl Limiter {
    /// Creates a limiter with the default 2 ms look-ahead, 120 ms release and
    /// a -1 dBFS ceiling.
    pub fn new(sample_rate: u32) -> Self {
        Self::with_settings(
            sample_rate,
            DEFAULT_CEILING_DB,
            DEFAULT_LOOKAHEAD_S,
            DEFAULT_RELEASE_S,
        )
    }

    /// Creates a limiter. `ceiling_db` is the highest output peak in dBFS.
    pub fn with_settings(
        sample_rate: u32,
        ceiling_db: f32,
        lookahead_s: f32,
        release_s: f32,
    ) -> Self {
        let rate = sample_rate.max(1) as f32;
        let ceiling = if ceiling_db.is_finite() {
            10.0_f32.powf(ceiling_db.min(0.0) / 20.0)
        } else {
            1.0
        };
        let lookahead = if lookahead_s.is_finite() && lookahead_s > 0.0 {
            ((lookahead_s * rate).round() as usize).max(1)
        } else {
            1
        };
        let release = if release_s.is_finite() && release_s > 0.0 {
            1.0 - (-1.0 / (release_s * rate)).exp()
        } else {
            1.0
        };
        Self {
            ceiling,
            lookahead,
            delay: vec![0.0; lookahead * 2],
            delay_pos: 0,
            min_values: vec![1.0; lookahead],
            min_index: vec![0; lookahead],
            min_head: 0,
            min_len: 0,
            box_values: vec![1.0; lookahead],
            box_pos: 0,
            box_sum: lookahead as f64,
            gain: 1.0,
            release,
            frame: 0,
        }
    }

    /// Output ceiling as a linear amplitude.
    pub fn ceiling(&self) -> f32 {
        self.ceiling
    }

    /// Frames of delay the limiter adds.
    pub fn latency_frames(&self) -> usize {
        self.lookahead - 1
    }

    /// Current gain reduction as a linear factor (1.0 = none).
    pub fn gain(&self) -> f32 {
        self.gain
    }

    /// Limits one interleaved stereo frame in place.
    #[inline]
    pub fn process_frame(&mut self, frame: &mut [f32]) {
        let (left, right) = (frame[0], frame[1]);
        let peak = left.abs().max(right.abs());
        let required = if peak > self.ceiling && peak.is_finite() {
            self.ceiling / peak
        } else if peak.is_finite() {
            1.0
        } else {
            0.0
        };

        // Sliding minimum over the last `lookahead` required gains.
        let capacity = self.lookahead;
        while self.min_len > 0 {
            let back = (self.min_head + self.min_len - 1) % capacity;
            if self.min_values[back] >= required {
                self.min_len -= 1;
            } else {
                break;
            }
        }
        if self.min_len > 0
            && self.min_index[self.min_head] + capacity as u64 <= self.frame
        {
            self.min_head = (self.min_head + 1) % capacity;
            self.min_len -= 1;
        }
        let slot = (self.min_head + self.min_len) % capacity;
        self.min_values[slot] = required;
        self.min_index[slot] = self.frame;
        self.min_len += 1;
        let window_min = self.min_values[self.min_head];

        // Box filter, so the gain ramps down across the look-ahead.
        self.box_sum += f64::from(window_min) - f64::from(self.box_values[self.box_pos]);
        self.box_values[self.box_pos] = window_min;
        self.box_pos = (self.box_pos + 1) % capacity;
        let smoothed = (self.box_sum / capacity as f64).clamp(0.0, 1.0) as f32;

        // Instant attack (already smoothed), slow release.
        if smoothed < self.gain {
            self.gain = smoothed;
        } else {
            self.gain += (smoothed - self.gain) * self.release;
        }

        // Delay line: read the frame written `lookahead - 1` frames ago.
        let write = self.delay_pos * 2;
        self.delay[write] = left;
        self.delay[write + 1] = right;
        let read = ((self.delay_pos + 1) % capacity) * 2;
        let ceiling = self.ceiling;
        frame[0] = (self.delay[read] * self.gain).clamp(-ceiling, ceiling);
        frame[1] = (self.delay[read + 1] * self.gain).clamp(-ceiling, ceiling);
        self.delay_pos = (self.delay_pos + 1) % capacity;
        self.frame += 1;
    }

    /// Limits interleaved stereo samples in place. A trailing odd sample is
    /// left untouched.
    pub fn process(&mut self, out: &mut [f32]) {
        for frame in out.chunks_exact_mut(2) {
            self.process_frame(frame);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    #[test]
    fn loud_sine_never_exceeds_the_ceiling() {
        let rate = 48_000;
        let mut limiter = Limiter::new(rate);
        let ceiling = limiter.ceiling();
        assert!((ceiling - 0.891_250_9).abs() < 1e-5);
        let mut peak = 0.0_f32;
        for n in 0..rate as usize {
            // +6 dBFS bass sine with a sudden +12 dBFS spike halfway.
            let amplitude = if n == 24_000 { 4.0 } else { 2.0 };
            let value = amplitude * (TAU * 60.0 * n as f32 / rate as f32).sin();
            let mut frame = [value, -value];
            limiter.process_frame(&mut frame);
            peak = peak.max(frame[0].abs()).max(frame[1].abs());
        }
        assert!(peak <= ceiling, "peak {peak} above ceiling {ceiling}");
        assert!(peak > ceiling * 0.9, "limiter should not over-attenuate: {peak}");
    }

    #[test]
    fn quiet_audio_passes_through_delayed_and_unchanged() {
        let mut limiter = Limiter::new(48_000);
        let latency = limiter.latency_frames();
        let input: Vec<f32> = (0..1_000).map(|n| 0.5 * (n as f32 * 0.01).sin()).collect();
        let mut output = Vec::new();
        for value in &input {
            let mut frame = [*value, *value];
            limiter.process_frame(&mut frame);
            output.push(frame[0]);
        }
        for n in latency..input.len() {
            assert!((output[n] - input[n - latency]).abs() < 1e-6);
        }
        assert_eq!(limiter.gain(), 1.0);
    }

    #[test]
    fn gain_recovers_after_a_peak() {
        let mut limiter = Limiter::new(48_000);
        let mut frame = [3.0, 3.0];
        limiter.process_frame(&mut frame);
        for _ in 0..48_000 {
            let mut frame = [0.1, 0.1];
            limiter.process_frame(&mut frame);
        }
        assert!(limiter.gain() > 0.99);
    }

    #[test]
    fn single_frame_lookahead_still_holds_the_ceiling() {
        let mut limiter = Limiter::with_settings(1_000, -1.0, 0.0, 0.1);
        assert_eq!(limiter.latency_frames(), 0);
        let mut frame = [5.0, -5.0];
        limiter.process_frame(&mut frame);
        assert!(frame[0] <= limiter.ceiling() && frame[1] >= -limiter.ceiling());
    }
}
