//! Audio source abstraction.

/// A stereo audio provider that renders into a caller-owned, interleaved
/// buffer.
///
/// `out` must contain at least `frames * 2` samples (L, R, L, R, ...); the
/// implementation fills exactly `out[..frames * 2]`. The mixer bus is stereo
/// because every real source in this app (MIDI synth, decoded audio/video,
/// YouTube) is stereo-or-wider; a mono source adapter can duplicate its one
/// channel into both slots.
///
/// Implementations must not allocate, lock, or perform I/O inside `render`.
pub trait Source: Send {
    /// Renders exactly `frames` interleaved stereo frames into
    /// `out[..frames * 2]`.
    fn render(&mut self, out: &mut [f32], frames: usize);

    /// Whether this source has rendered its final frame.
    ///
    /// Called from the same real-time audio callback as `render`: this
    /// must not allocate, lock, or perform I/O either.
    fn is_finished(&self) -> bool {
        false
    }
}
