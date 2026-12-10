//! Offline-rendering audio core for KUMA Karaoke Studio.
//!
//! This crate deliberately has no device I/O, decoding, or MIDI dependencies.
//! Later tickets add those adapters on top of the [`Source`], [`Clock`], and
//! [`Mixer`] primitives defined here.

pub mod clock;
pub mod engine;
pub mod eq;
pub mod limiter;
pub mod mixer;
pub mod source;

pub use clock::Clock;
pub use engine::{
    Command, CrossfadeCurve, DeckId, DeckStatus, Engine, EngineCommand, EngineCore, EngineHandle,
};
pub use eq::Eq;
pub use limiter::Limiter;
pub use mixer::{Curve, Deck, Mixer};
pub use source::Source;
