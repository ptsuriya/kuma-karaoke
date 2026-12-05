//! A sample-accurate frame counter.

/// Counts rendered frames against a fixed sample rate.
///
/// The clock is a plain value type so it can be copied into a render loop or
/// advanced from a worker thread without locking.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Clock {
    sample_rate: u32,
    frame: u64,
}

impl Clock {
    /// Creates a clock at frame zero.
    pub const fn new(sample_rate: u32) -> Self {
        Self {
            sample_rate,
            frame: 0,
        }
    }

    /// Sample rate in frames per second.
    pub const fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Current frame index.
    pub const fn frame(&self) -> u64 {
        self.frame
    }

    /// Current position in seconds.
    pub fn seconds(&self) -> f64 {
        self.frame as f64 / self.sample_rate as f64
    }

    /// Advances by `frames` and returns the frame index before the advance.
    pub fn advance(&mut self, frames: u64) -> u64 {
        let previous = self.frame;
        self.frame = self.frame.saturating_add(frames);
        previous
    }

    /// Sets the frame index directly.
    pub fn set_frame(&mut self, frame: u64) {
        self.frame = frame;
    }

    /// Returns the clock to frame zero.
    pub fn reset(&mut self) {
        self.frame = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn advances_and_reports_time() {
        let mut clock = Clock::new(48_000);
        assert_eq!(clock.advance(480), 0);
        assert_eq!(clock.frame(), 480);
        assert_eq!(clock.seconds(), 0.01);
        assert_eq!(clock.advance(95_520), 480);
        assert_eq!(clock.frame(), 96_000);
        assert_eq!(clock.seconds(), 2.0);
        clock.reset();
        assert_eq!(clock.frame(), 0);
    }
}
