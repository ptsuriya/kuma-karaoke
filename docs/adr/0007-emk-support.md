# ADR-0007: Opening `.emk` containers, and read-only analysis of `.prk` / `.smk` song files

## Status

Accepted — user approved 2026-12-10 ("เอากฎออกไป แล้วลองอ่าน .prk smk ได้เลย เอาเพลงเเดียวก่อนนะ").

## Context

The project rule until now was that EMK is never opened: `docs/PLAN-event.md`
recorded "EMK is never opened" and `docs/specs/ncn-fixes.md` §4 told workers
never to decode EMK files. The reason was caution, not a technical obstacle.

The user's own libraries on `F:` hold three kinds of song file (surveyed in
`docs/research/karaoke-format-survey.md`):

- `F:\MIDI-2026-01\2026-01\NCN` — 50 NCN triplets, already supported.
- `F:\MIDI-2026-01\2026-01\EMK` — 50 `.emk` containers of the same songs.
- `F:\Song` — 84,579 `.prk` files, and `F:\karaoke\SONIC\177` — 55 Sonic
  Karaoke `.smk` / `.sog` files. Both are undocumented and encrypted.

The user asked to drop the EMK rule, and to try reading `.prk` and `.smk` —
one song first.

## Decision

- **EMK may be opened and decoded.** The container layout is publicly
  documented (fixed 8-byte XOR key, one zlib stream per part, a part table
  near the end of the file) and has open implementations. Decoding produces
  exactly the NCN triplet KUMA already parses: on the user's 50 files the
  decoded `MIDI_DATA` / `LYRIC_DATA` / `CURSOR_DATA` parts are byte-identical
  to the `.mid` / `.lyr` / `.cur` of the same song in the NCN folder. So EMK
  support is reading a published container format, not reverse engineering a
  program.
- **The two sentences that forbade it no longer apply**: `docs/PLAN-event.md`'s
  "EMK is never opened" and `docs/specs/ncn-fixes.md` §4's "never attempt to
  decode or reverse-engineer EMK files".
- **AGENTS.md guardrail 5 is unchanged.** It covers SysKaraoke, a different
  program, and nothing here needs it.
- **No vendor program is downloaded, launched, inspected or decompiled** —
  not eXtreme Karaoke, not Sonic Karaoke, not whatever produces `.prk`. Work
  on `.prk` / `.smk` / `.sog` is limited to read-only analysis of the user's
  own data files on their own machine. Anything that would need a vendor
  binary is out of scope until the user says otherwise.
- **Nothing is called supported on a guess.** A decoder counts only once it
  has been checked against the user's real files and, for an encrypted format,
  against known plaintext.
- Guardrails 3 and 8 are unchanged: no song file is committed, uploaded or
  synced anywhere, and tests stay offline and deterministic on synthetic
  fixtures.

## Consequences

- EMK libraries work. The library root is the folder that contains
  `EMK/<folder>/*.emk` — for the user's files that is
  `F:\MIDI-2026-01\2026-01`, not the `EMK` folder itself. `crates/kuma-midi`
  gains an `emk` module (decode + load, feeding `load_ncn`), the desktop
  catalog scans `EMK/` alongside `SONG/`/`LYRICS/`/`CURSOR/`, and
  `play_song` / `prepare_next` load a container when one exists for the id.
  When a song exists both as an NCN triplet and as a container, the triplet
  is listed and played.
- The catalog cache file moved to `.kuma_catalog.v5.json`, because
  `SongEntry` gained a `format` field.
- `flate2` (MIT OR Apache-2.0) is now a dependency of `kuma-midi`, recorded in
  `docs/LICENSES.md`.
- `.prk` and `.smk` / `.sog` stay unsupported. Whether they can be read at
  all is an open question; this ADR authorises looking, not shipping.
- Removing a vendor's file obfuscation can carry legal risk even for files
  the user owns, and more so if the result is redistributed. This ADR records
  that the owner asked for it for their own files; it is not a legal opinion
  and not a clearance for redistribution.

## Update 2026-12-10: analysis run, and the owner stopped short of the vendor program

The owner then authorised cracking the two encrypted formats outright
("แงะได้เลย"). That authorisation was used for read-only analysis of the user's
own data files only, and it is spent: the results are in
`docs/research/karaoke-format-survey.md`. Neither format could be read without
the vendor program:

- `.prk` uses per-file key material and a real cipher, with no library-wide
  keystream and no known plaintext.
- Sonic `.smk` / `.sog` keep a deterministic per-song metadata block followed
  by per-file encrypted payloads; no plaintext region, no reused keystream, and
  no known-plaintext match.

The owner then decided not to pursue the vendor program ("ถ้าต้องมีโปรแกรมจริง
ไม่ต้องเอาก็ได้ เอาเท่าที่ได้"). No vendor installer was run, and none is
installed on this machine. If the question is reopened later it needs the
vendor program or one exported known-plaintext song, plus a fresh owner
decision recorded here.
