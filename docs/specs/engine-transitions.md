# Spec: crossfade / transition engine (T-E1, T-E2, T-E3)

Wires the already-built `kuma-audio` dual-deck Mixer abstraction into the
real playback path. Guardrail 7 (nothing on the audio callback may
allocate/lock/do I/O/log) and guardrail 9 (a crossfade never starts
before the final timed lyric line ends) apply to every part of this.

## §1 Engine core in kuma-audio (T-E1, Tier 3, Rust)

Files: `crates/kuma-audio/src/{source.rs,engine.rs,lib.rs,mixer.rs}`,
plus `crates/kuma-synth/src/lib.rs` (only the `Send` bound and an
`is_finished` implementation — do not touch anything else in kuma-synth;
run this ticket after T-K1 lands, since both touch that file).

`Source` trait changes (`source.rs`):
- `pub trait Source: Send` (add the bound).
- Add `fn is_finished(&self) -> bool { false }` (default impl; only
  `SoundFontSynth` overrides it meaningfully for now).

New `engine.rs`:
- `Engine::new(rate: u32, max_block: usize) -> (EngineHandle, EngineCore)`
  — `EngineHandle` lives on the control thread, `EngineCore` moves into
  the cpal callback closure.
- Commands flow control -> audio callback through an `rtrb` ring buffer
  of capacity 32 (add the `rtrb` crate — already staged in T0-DEPS).
  Retired sources flow audio callback -> control through a separate
  `rtrb` ring of capacity 16, so the callback never calls `drop` on a
  `Box<dyn Source>` that owns anything heavier than POD state. If that
  retire-ring is ever full, the core holds retired sources in a fixed
  `[Option<Box<dyn Source>>; 4]` array rather than dropping them
  on-callback (dropping must only ever happen via
  `EngineHandle::collect_garbage`, called from the control thread).

Commands (sent via the command ring):
- `Load { deck: DeckId, source: Box<dyn Source>, generation: u64 }`
- `Start { deck: DeckId, fade_in_frames: u32 }`
- `Stop { deck: DeckId, fade_out_frames: u32 }` — gain ramps to 0 over
  that many frames; the source is retired once the ramp completes.
- `Crossfade { to: DeckId, frames: u32, curve: CrossfadeCurve }` —
  equal-power crossfade between whichever deck is currently active and
  `to`.
- `ArmOnFinish { deck: DeckId }` — in the exact `process()` call where the
  *currently active* deck's `is_finished()` first becomes true, start the
  armed deck at full gain beginning on the very next frame (sample-
  accurate gapless).
- `SetMaster { gain: f32, frames: u32 }`

Per-deck status, exposed as atomics `EngineHandle` can read without
locking: `generation: AtomicU64`, `frames: AtomicU64` (frames rendered on
this deck at its current generation), `finished: AtomicBool`,
`active: AtomicBool`.

`EngineHandle::collect_garbage()` drains the retire ring and drops each
source — must only be called from the control thread, never the audio
callback.

`crates/kuma-synth/src/lib.rs`: implement `is_finished` for
`SoundFontSynth` by returning its sequencer's `end_of_sequence()` (make
that accessor non-private if it currently is, or add a thin public
wrapper — check the actual visibility before assuming it needs changing).

### Acceptance (§1)

```
cargo test -p kuma-audio -p kuma-synth
```

Required tests:
- `assert_no_alloc` wrapped around `EngineCore::process` while commands
  are actively being drained from the ring, proving the real-time path
  allocates nothing even mid-command.
- An armed gapless start begins exactly on the frame immediately after
  the finished deck's last rendered frame (no gap, no overlap).
- A retired source is dropped only via `EngineHandle::collect_garbage`
  (never inside `process`), proven with a counter incremented in a test
  `Drop` impl that must stay at 0 until `collect_garbage` runs.

Reviewed by Opus for real-time-safety before T-E2 starts.

## §2 Player wiring (T-E2, Tier 3, Rust, after T-E1 and T-K1)

Files: `apps/desktop/src-tauri/src/player/{mod.rs,audio.rs,transition.rs}`
(new file for this ticket), `src/lib.rs` (handler list only),
`crates/kuma-midi/src/lib.rs` (add `first_note_tick` and
`last_note_end_tick` helpers if they don't already exist in a usable
form — check before adding duplicates).

- One persistent `cpal::Stream`, created once, whose callback runs
  `EngineCore::process` into a stereo scratch buffer and maps it to the
  device's actual channel layout exactly as `build()` does today (reuse
  that mapping logic, don't rewrite it).
- A control thread ticks every 20ms. Each tick: calls
  `collect_garbage()`; checks deck status atomics; fires any scheduled
  transition whose time has arrived; emits a Tauri event
  `"deck-switched"` with payload `{ generation: u64, now_playing:
  NowPlaying }` whenever the active deck changes.
- `play_song` (existing command, now internally using the engine):
  prepares the song (parse + synth construction) on a worker thread,
  loads it into whichever deck is currently idle, crossfades in over a
  **hard-coded 30ms** (not user-configurable — this is a click-avoidance
  ramp, not the user-facing transition), and returns `NowPlaying`
  including:
  - `generation: u64`
  - `start_offset: f64` (seconds trimmed from the front — see leading-
    silence trim below; `0.0` when not applicable)
  - `transition_point: f64` = `max(final_timed_line_end_s,
    last_note_end_s - crossfade_s)`. **Must never be earlier than the
    final timed lyric line's end** — add a unit test asserting this
    invariant directly (guardrail 9).
- New command `prepare_next(root, folder, id, soundfont, pitch) ->
  Result<(), String>`: loads the given song into whichever deck is
  currently idle, without starting it.
  - Transition mode "Gapless": sends `ArmOnFinish` for that deck.
  - Transition mode "SmartNonstop": the control thread (not the caller)
    issues `Start` plus a scheduled `Crossfade` of `crossfade_s` once the
    active deck's elapsed time reaches its `transition_point`.
- Leading-silence trim (SmartNonstop only, not Gapless): on the
  prepare-thread (never the audio callback), render and discard audio
  from a freshly-loaded song up to `first_note_s - 0.5s` (clamped to at
  most 15s total), report the actual trimmed duration back as
  `start_offset` in the eventual `NowPlaying` for that song.
- New command `fade_out(seconds: f64)` — fades the active deck out over
  the given duration (used for a MIDI->YouTube handoff from the UI side).
- New command `set_transition(mode: "Off" | "Gapless" | "SmartNonstop",
  crossfade_s: f64)` — `crossfade_s` clamped to `0.0..=10.0`.
- `position` (existing command) now returns `{ generation: u64, seconds:
  f64, finished: bool }` instead of a bare `Option<f64>` — update its
  one caller in the UI accordingly (coordinate with whoever has T-E3, or
  note the breaking change clearly in your report if you land first).
- `stop_song` fades the active deck out over 50ms before stopping
  (click-avoidance), rather than cutting instantly.
- Nothing crosses into the audio callback except command structs sent
  through the engine's command ring — no `String`, no `Vec` allocation,
  no logging, inside `process()` or anything it calls.

### Acceptance (§2)

```
cargo test -p kuma-desktop -p kuma-midi
```

Required: a unit test on `transition_point`'s invariant (never earlier
than the final timed lyric line's end) using at least one real or
synthetic song where `last_note_end_s - crossfade_s` would otherwise be
earlier than the lyrics end, and the SmartNonstop crossfade-timing math.

The orchestrator then runs the real-data
`real_songs_render_and_reach_the_audio_device` ignored test and manually
listens to one MIDI->MIDI transition end-to-end by hand before signing
off.

## §3 UI transition controls + YouTube handoff (T-E3, Tier 2, TS, after T-E2)

Files: `apps/desktop/ui/src/youtube.tsx`,
`components/{SettingsPanel,NowPlayingView}.tsx` (or `App.tsx` if
T-SPLIT/T-K2 haven't landed their component split yet), `useQueue.ts`.

- A settings panel control: transition mode (Off / Gapless /
  SmartNonstop) and crossfade seconds (0-10, step 0.5). Default:
  SmartNonstop, 4s. Calls `set_transition`.
- When a song starts and the next queue item is MIDI, call
  `prepare_next` proactively (don't wait until the current song is
  nearly done).
- On the `"deck-switched"` Tauri event: pop the queue, swap the
  displayed lyrics to the new song, apply `start_offset` to the lyric-
  timing clock so synced lyrics still line up after a leading-silence
  trim.
- **MIDI -> YouTube handoff:** at `transition_point`, call `fade_out
  (crossfade_s)`, then create the `YouTubeScreen` player and ramp its
  volume from 0 to 100 over ~300ms steps via the IFrame API's
  `setVolume` (never jump straight to 100).
- **YouTube -> MIDI handoff:** poll `getCurrentTime()`/`getDuration()`
  every 500ms while a YouTube video plays; once the player state is
  PLAYING and remaining time <= `crossfade_s`, ramp the YouTube player's
  volume down via `setVolume` and call `play_song` for the next item.
- Status chip in the now-playing view: "ต่อเนื่อง (Gapless)" (continuous)
  only when the transition is MIDI->MIDI with the next song already
  prepared; otherwise "เฟดเปลี่ยนเพลง – YouTube ไม่รับประกันความต่อเนื่อง"
  (fade transition - YouTube continuity not guaranteed) — this wording
  must not claim gapless/seamless for anything touching YouTube
  (guardrail 4).

### Constraints

- Never mute or seek a YouTube player outside of the handoff windows
  described above.
- Never change YouTube volume except during the final `crossfade_s`
  seconds of a MIDI->YouTube handoff, or the final `crossfade_s` seconds
  before a YouTube->MIDI handoff.
- Never attempt to detect or skip ads.

### Acceptance

```
npm --prefix apps/desktop/ui run build
```
