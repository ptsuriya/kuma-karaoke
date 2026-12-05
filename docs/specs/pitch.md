# Spec: pitch/key adjustment, wired from UI to the existing transpose() (T-K1, T-K2)

`kuma_midi::transpose()` and `kuma_midi::scale_tempo()` already exist and
are tested; they are simply never called from the Tauri layer or the UI.
This wires them up. Disabled entirely for YouTube items (guardrail 4 /
PLAN.md scope-cut: no pitch control exists via the official IFrame API).

## Rust (T-K1)

`crates/kuma-midi/src/lib.rs`:
- Add `pub fn transposed_key_name(original_key: &str, semitones: i32) ->
  String`.
  - Parses a root note A-G with an optional `#`/`b` accidental, plus an
    optional trailing `m` (minor).
  - Transposes the root by `semitones` (mod 12), using flat spelling for
    the conventionally-flat keys (Eb, Ab, Bb, Db, Gb) and sharp spelling
    otherwise.
  - If `original_key` cannot be parsed as a key name, return
    `format!("{original_key} ({:+})", semitones)` (e.g. "C#m (+2)") rather
    than failing.
  - Unit tests: `"Eb"` + 2 semitones -> `"F"`; `"Gm"` - 3 semitones ->
    `"Em"`; an unparseable key falls back to the `(+n)` suffix form.

`crates/kuma-synth/src/lib.rs`:
- Add `SoundFontSynth::used_original_bytes(&self) -> bool` (or equivalent
  accessor) exposing whether `parse_transformed_or_original` fell back to
  `song.original` for this instance — needed so the player can honestly
  report when a pitch/tempo adjustment silently had no effect.

`apps/desktop/src-tauri/src/player.rs` (or `player/mod.rs` /
`player/audio.rs` after T-SPLIT):
- `play_song` gains a `pitch: i32` parameter. Clamp it server-side to
  `-12..=12` before use (protocol range per ADR/amendment). Call
  `kuma_midi::transpose(&mut ncn.song, pitch)` before building the synth,
  only when `pitch != 0`.
- `NowPlaying` gains three fields: `pitch: i32` (echo of the input),
  `key: String` (via `transposed_key_name(header_key, pitch)`, replacing
  today's untransposed `ncn.key`), `pitch_applied: bool` (`!synth
  .used_original_bytes()`).

## Acceptance (Rust)

```
cargo test -p kuma-midi -p kuma-synth -p kuma-desktop
```

## UI (T-K2, after T-K1 lands)

`apps/desktop/ui/src/components/QueuePanel.tsx` and
`NowPlayingView.tsx` (or `App.tsx` if T-SPLIT hasn't landed yet — check
`docs/specs/split.md`'s status before starting):
- Add a - / + stepper control on each MIDI `QueueItem` (range -6..+6,
  step 1), and on the now-playing view for the currently-playing song.
  Store it as `QueueItem.pitch` (new field on the MIDI variant of the
  existing `QueueItem` union type; default `0`).
- Changing the pitch of the song that is **currently playing** (not a
  queued-but-not-yet-started item) shows a confirm dialog — Thai text
  "เริ่มเพลงใหม่ในคีย์ใหม่?" (restart in the new key?) — and on confirm
  calls `play_song` again with the new pitch, replacing the current
  playback.
- Display the key name returned in `NowPlaying.key` (already transposed),
  not a client-recomputed one.
- When `NowPlaying.pitch_applied === false`, show a small inline notice:
  "เพลงนี้ปรับคีย์ไม่ได้ เล่นคีย์เดิม" (this song can't change key,
  playing in the original key).
- The pitch control is **not rendered at all** for `QueueItem`s where
  `kind === "youtube"`. Instead show a static hint: "YouTube ปรับคีย์ไม่ได้"
  (YouTube can't change key).

## Acceptance (UI)

```
npm --prefix apps/desktop/ui run build
```

## Constraints

- Never send a non-zero pitch for a YouTube item to any backend command.
- `transposed_key_name` must not panic on malformed input — this is
  user-facing display text parsed from real `.lyr` files, which are not
  always clean.
