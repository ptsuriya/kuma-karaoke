# Karaoke library format survey (`.ncn`, `.emk`, `.prk`, `.smk`, `.sog`)

Survey date: 2026-12-10. Requested by the user ("these are all the karaoke
files — can the program support them?"), then "skip NCN, go EMK, remove the
rule, and try reading .prk and .smk — one song first". This note records what
the files themselves show and what supporting each format costs.

Scope and method: read-only inspection of the user's own files on `F:`. No
player binary was downloaded, launched, inspected or decompiled, and nothing
was extracted, converted or written back to the libraries. Byte-level facts
come from reading headers, measuring entropy and byte statistics, comparing
ciphertext across files, and probing known plaintext (song titles from the
folder's own list file, standard file headers) in memory. EMK was decoded
because its layout is publicly documented; the two encrypted formats were only
analysed, never decrypted into output.

## Libraries

| Path | Contents | Size | Nature |
|---|---|---|---|
| `F:\MIDI-2026-01\2026-01\NCN` | 50 × (`.mid` + `.lyr` + `.cur`) in `SONG`/`LYRICS`/`CURSOR` | 3 MB | Plain NCN triplet |
| `F:\MIDI-2026-01\2026-01\EMK` | 50 × `.emk` | 3 MB | eXtreme Karaoke container, XOR + zlib |
| `F:\Song` | 84,579 × `.prk` under `0-9`/`A-Z` folders | 4.4 GB | `PRKSONG` container, encrypted body |
| `F:\karaoke\SONIC\177` | 25 `.smk` + 30 `.sog` + 1 list `.txt` | 149 MB | Sonic Karaoke container, encrypted body |

Spot checks: `10015013.mid` begins `4D 54 68 64` (`MThd`), and its `.lyr`
companion decodes as Windows-874 Thai, i.e. the NCN triplet is well formed.

## 1. NCN — supported today

`crates/kuma-midi/src/ncn.rs` already loads the `.mid` + `.lyr` + `.cur`
triplet, and `apps/desktop/src-tauri/src/player/catalog.rs` scans
`<root>/SONG/<folder>/*.mid` with companions from `<root>/LYRICS` and
`<root>/CURSOR`. `F:\MIDI-2026-01\2026-01\NCN` has exactly that layout, so it
works with no code change — only the library root has to point at it.

## 2. EMK — supported since 2026-12-10

EMK is a container of the same NCN triplet plus metadata. The scheme (fixed
8-byte XOR key `AF F2 4C 9C E9 EA 99 43`, then per-part zlib streams, `.SFDS`
signature after decrypting, part table near the end of the file) is publicly
documented and has open implementations (`emk-rs`, MIT; `@karaplay/file-coder`;
community write-ups). It is therefore a published format, not a binary to
reverse engineer.

The project now decodes it (`crates/kuma-midi/src/emk.rs`, desktop catalog and
play path), by the owner's decision in `docs/adr/0007-emk-support.md`. Checked
against the user's 50 files: every file decodes with strict zlib inflate, each
part's inflated length matches the table, the stored MD5 of each part matches
its inflated bytes, and `MIDI_DATA` / `LYRIC_DATA` / `CURSOR_DATA` are
byte-identical to the `.mid` / `.lyr` / `.cur` of the same song in the NCN
folder. All 50 also load through `load_ncn`. The library root is the folder
that contains `EMK/<folder>/*.emk` — `F:\MIDI-2026-01\2026-01` for these files.

The header carries fields the format does not define the meaning of; they are
skipped by their type tag and never interpreted. The part checksum is not
verified, because zlib already checksums every stream.

## 3. `.prk` — 84,579 songs, undocumented encrypted container

Observed layout (stable across a 400-file sample):

| Offset | Bytes | Content |
|---|---|---|
| 0–6 | 7 | ASCII `PRKSONG` |
| 7 | 1 | `0x02` (format version) |
| 8–20 | 13 | varies on every file (candidate per-file IV/key/song code) |
| 21 | 1 | `0x00` or `0x01` only |
| 22–23 | 2 | always `00 00` |
| 24–EOF | rest | body, entropy 7.997 bit/byte |

Size range 3.6 KB–570 KB, median 49 KB — consistent with MIDI + lyric data,
not audio. No zlib/deflate/gzip stream inflates from any candidate offset. No
public specification or open-source reader was found in English or Thai
searches.

Analysis run on 2026-12-10 (read-only, one song plus a 48-file sample):

- The 13 bytes at offset 8–20 differ in **every** file (48 of 48 sampled), and
  no two files share more than 1 leading body byte, so the key material is
  per-file. There is no library-wide keystream to attack.
- The body is statistically indistinguishable from random: byte-frequency
  peak/mean 1.03 (a real plaintext `.mid` corpus gives 69.8), 0 repeated 8-byte
  windows in 305,589, and no repeating key — the share of `C[i] ^ C[i+L] == 0`
  is 0.39% for every `L` from 1 to 1024, exactly the random-data value.

Feasibility: **not readable from the files alone.** It needs the program that
writes `.prk`, which is not installed on this machine and whose vendor is not
identified.

## 4. `.smk` / `.sog` — Sonic Karaoke, hardlock-protected

Container header: `u32 chunk count` (`4` for every `.smk`, `25`–`52` for
`.sog`), `u32 name length = 7`, ASCII `177.num`, then an encrypted body from
offset 15. The list `.txt` in the same folder (UTF-8) names the `.sog` entries
as guitar-live recordings (SOG = live audio, 4–8 MB each).

Analysis run on 2026-12-10 (read-only, one song plus all 55 files):

- **The leading block is per-song metadata, not ciphertext.** The `.smk` and
  `.sog` versions of the same song share 172–241 identical leading bytes; the
  folder's own list confirms all 7 such pairs are the same song (for example
  `SMK3627` and `SMKL7388` are both "กลางมหาสมุทร"). Different songs share
  nothing, so the block is deterministic for a song rather than encrypted per
  file.
- **That block is not text either.** The raw title, artist and id bytes appear
  in 0 of 55 files, and the share of its bytes that look like Windows-874 text
  (139–158 of 200) is what random data gives (~73%), so it is compressed or
  binary.
- **The payload after it is encrypted per file.** Byte statistics are flat
  (peak/mean 1.07 against 69.8 for a plaintext `.mid` corpus), no repeating
  key at any length up to 1024, no repeated 8-byte window inside a file, and a
  many-time-pad search that aligned all 25 `.smk` chunks against each other
  found no reused keystream (best mean aligned XOR zero-share 1.99%, against a
  ~1.5% noise floor and ~7% expected for aligned MIDI).
- **`.sog` files do share 8–11 byte windows across songs** at offsets that
  differ by multiples of 8, which `.smk` files never do. That fits common
  unencrypted structures or shared audio material in the `.sog` container,
  not a reused keystream.
- **Known plaintext does not break it.** The folder's own list gives title,
  artist and id for all 55 files; searched as UTF-8 and Windows-874 at every
  offset of the first 600 bytes, the best recovered key fits 1 song in 30.
  Container/audio/MIDI headers (`MThd`, `RIFF`, `WAVE`, `ID3`, `OggS`, `fLaC`,
  chunk names) share no keystream across songs, and as raw bytes they only
  appear as chance matches deep inside compressed audio.

Feasibility: **not readable from the files alone.** It needs the Sonic Karaoke
program (which ships with a USB hardlock dongle) or one exported
known-plaintext song, and the payoff is mostly recorded audio, which is outside
this project's MIDI/synth and privacy model. The owner decided on 2026-12-10
not to pursue the vendor program. What the library does give without it is its
own list file, `รายชื่อเพลง พ.ย. 69 โฟเดอร์ 177.txt`: title and artist for all
55 songs.

## If a vendor-binary route is chosen later

Agent-driven binary analysis (REA, Hopper/Ghidra/IDA) would need, per format:

1. the vendor executable or DLL that parses the format, plus the dongle if required;
2. one known-plaintext pair (same song exported by the vendor as MIDI/NCN) to
   verify a candidate decoder byte-for-byte;
3. an explicit owner decision, since `docs/adr/0007-emk-support.md` authorises
   only read-only analysis of the user's own data files, not inspecting or
   decompiling any vendor program;
4. acceptance of the legal risk of DRM circumvention, especially for a public
   event, independent of the files being owned.

Rough effort with the binary in hand: 3–6 days per format when the crypto
routine is located quickly, with no guarantee of success. Two formats ≈ 1–2
weeks.

## Recommendation

1. Use EMK (or NCN) now: point the app at `F:\MIDI-2026-01\2026-01` for the 50
   EMK songs, or at `F:\MIDI-2026-01\2026-01\NCN` for the same songs as NCN.
2. Leave `.prk` and Sonic `.smk`/`.sog` unopened. Both were analysed and both
   are encrypted with a real cipher (`.prk` with per-file key material, Sonic
   with a per-chunk keystream), so neither can be read without the vendor
   program. Revisit only with the binary, an exported known-plaintext song, and
   an owner decision recorded in an ADR.
