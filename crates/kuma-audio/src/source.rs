//! Audio source abstraction.

/// A mono audio provider that renders into a caller-owned buffer.
///
/// `out` must contain at least `frames` samples; the implementation fills
/// exactly `out[..frames]`. The core mixer uses a mono bus so gain staging and
/// future DSP can be tested without locking in a channel layout. Channel
/// mapping belongs in the adapters added by later tickets.
///
/// Implementations must not allocate, lock, or perform I/O inside `render`.
pub trait Source {
    /// Renders exactly `frames` samples into `out[..frames]`.
    fn render(&mut self, out: &mut [f32], frames: usize);
}
