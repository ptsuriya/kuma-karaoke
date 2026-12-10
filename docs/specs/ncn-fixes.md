# Spec: remaining NCN parse-rate fixes

Three independent bugs found by an 8,000-song read-only real-data sample.
None of this touches EMK (guardrail 5) — NCN is the project's own,
non-encrypted format.

## §1 Case-insensitive companion lookup (T-N1, desktop catalog only)

Problem: `apps/desktop/src-tauri/src/player.rs` (or after T-SPLIT,
`catalog.rs`) builds `LYRICS/<folder>/<id>.lyr` and
`CURSOR/<folder>/<id>.cur` paths by exact-case string concatenation. On
the case-sensitive APFS/exFAT real library, a `.mid`'s companion files
sometimes differ only in letter case (e.g. `066006175.MID` next to
`066006175.Lyr`/`066006175.CUR`). ~5,923 songs are silently skipped by
`scan_folder` today because the exact-case read fails.

Fix:
- For each `SONG/<folder>` directory scanned, also read `LYRICS/<folder>`
  and `CURSOR/<folder>` once and build a
  `HashMap<String /* lowercased name */, String /* actual file name */>`
  for each.
- Match the `.mid` file's stem against these maps case-insensitively.
- `SongEntry` gains two fields: `lyr: String`, `cur: String` — the actual
  on-disk file names (not reconstructed from `id` + ext).
- `play_song`'s read path must use these stored names, not re-derive
  `{id}.lyr`/`{id}.cur`. Keep the existing `safe_name` check applied to
  the stored names.
- Bump the catalog cache file name to `.kuma_catalog.v2.json` (from
  `.kuma_catalog.json`) so an old cache without `lyr`/`cur` fields is
  never deserialized into the new `SongEntry` shape.

Acceptance: `cargo test -p kuma-desktop`. Add a test that creates
`X.MID`, `x.Lyr`, `X.CUR` in a temp dir (mixed case on purpose) and
confirms both `list_songs` finds it and the resolved paths used by
`play_song` are the on-disk names returned by `fs::read_dir`, not a
guessed exact-case path.

The orchestrator then re-runs:
```
KUMA_NCN_ROOT=/Volumes/DriveG/Download/karaoke/kuma-assets/NCN cargo test -p kuma-desktop --release -- --ignored --nocapture real_songs_parse
```
and records the new total songs listed (expect >= 77,000, up from
71,400).

## §2 Odd trailing byte in `.cur` files (T-N2, part 1)

File: `crates/kuma-midi/src/ncn.rs`, function `read_cursor_values`.

Problem: `read_cursor_values` uses `cur.chunks_exact(2)`, which silently
drops a trailing odd byte. Most real failing `.cur` files end in exactly
one lone `0xFF` byte — this is the final required cursor value encoded
as `0xFFFF`, split across the file boundary (one byte present, one
implied) — not corruption.

Fix: if `cur.len()` is odd, after reading all exact pairs, append one
more value `0xFFFF` to the result (treating the lone trailing byte as the
low byte of a would-be `0xFFFF`, consistent with the existing "trailing
0xFFFF means hold to end of song" handling already in this function).

Add a doc comment on `read_cursor_values` recording this as an observed
real-library trait (not a guess), the way the existing doc comment above
it already records the whole-value `0xFFFF` behavior.

## §3 Untimed trailer lines (T-N2, part 2)

File: `crates/kuma-midi/src/ncn.rs`, function `load_ncn` (or its
lyric/cursor-length-reconciliation helper).

Problem: many real `.lyr` files have 1-3 trailing body lines that are
pure credits/metadata with no corresponding cursor timing at all —
observed examples: `Music_By_นิค_คาราโอเกะ`, `Nick_Karaoke
Professional`, an email address, or a line containing only whitespace
and a DOS EOF byte (`\x1a`). These lines were never meant to be timed
lyrics; the cursor file correctly has no entries for them, but the
current required-value count still includes them, producing a spurious
shortfall.

Fix, applied when a shortfall is detected (`values.len() < required`):
1. Before counting, pop any trailing body lines that are empty,
   whitespace-only, or contain only whitespace plus `\x1a`.
2. Let `shortfall = required - values.len()`. Walk backward from the
   last remaining line, accumulating `(line.len() + 1)` (the `+1` for the
   line's own end-of-line cursor value) per line, while that running sum
   is still less than `shortfall`.
   - If the lines absorbing the full shortfall number at most
     `const MAX_UNTIMED_TAIL_LINES: usize = 3`, remove them from the
     set of lines being timed and recompute `required` over the
     remaining lines. `required` must now be `<= values.len()`; if
     it still is not, fall through to the existing error.
   - Otherwise return the same `MidiError::InvalidNcn` error as today
     (do not guess past 3 lines).
3. Expose the untimed lines as a new field `NcnSong.untimed_tail:
   Vec<String>` (decoded the same way as other lyric text, i.e. through
   the file's detected encoding). They must NOT be added to `lines` or
   to `song.lyrics` — they are dropped from the lyric display entirely,
   not shown mistimed.

Constraint: never shift or invent tick values for lines that ARE timed.
This fix only removes trailing untimed lines from the requirement; it
never changes the meaning of an existing cursor value.

### Acceptance (§2 + §3)

`cargo test -p kuma-midi`. New fixture-based tests required:
- An odd-length `.cur` (trailing lone `0xFF`) parses and its last cursor
  value is `0xFFFF`.
- A `.lyr` with a trailing credit-only line (no `\r`, non-lyric content)
  and a `.cur` that is short by exactly that line's requirement parses
  successfully, with the credit line appearing in `untimed_tail` and
  absent from `song.lyrics`.
- Same for a trailing `\x1a`/whitespace-only line.
- A shortfall reaching into a 4th trailing line still returns the
  existing error (do not silently drop more than `MAX_UNTIMED_TAIL_LINES`
  lines).
- Every existing/previously-passing fixture test in this file still
  passes unchanged (no regression on already-working files).

The orchestrator then re-runs the real-data `real_songs_parse` ignored
test and records the before/after failure-bucket counts in
`docs/research/ncn-parse-survey.md` (create it; include the date and the
exact command run).

## §4 Residual-failure survey (T-N3, after T-N1/T-N2 land)

This is an investigation ticket, not a guaranteed fix. Extend the
ignored `real_songs_parse` test (in `apps/desktop/src-tauri/src/player.rs`
or wherever T-SPLIT moves its test module) to:
- Print the count of songs whose shortfall still needs more than
  `MAX_UNTIMED_TAIL_LINES` trailing lines (i.e. still rejected by §3's
  line-3 cap).
- Bucket the remaining non-cursor-shortfall errors (header too short,
  file-read errors, etc. — the "other failure kinds" count from this
  session's diagnostic, currently 1,381) by message prefix.
- Print 5 sample song IDs (folder/id) per bucket so a human or a
  `--mode read` worker can inspect real files byte-level.

Write findings to `docs/research/ncn-residual-failures.md`: one
sub-section per bucket, with the 5 sample IDs, and a recommendation.
**Only recommend a fix ticket (T-N4) for a bucket with 500 or more
songs and a clear byte-level cause** — do not propose chasing long-tail
buckets under that size; note them as "accepted, archive-quality
sub-format or corruption, not pursued" instead. An EMK file that shows up in
the "other" bucket is no longer a reason to skip it: EMK is a documented
container of the same NCN triplet and is decoded by `kuma_midi::load_emk`
(docs/adr/0007-emk-support.md), so such a file is a bug in the EMK decoder or
in this survey, not an unknown format.
