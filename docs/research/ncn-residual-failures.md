# NCN residual-failure survey

Date: 2026-12-06  
Scope: T-N3, after T-N1 and T-N2  
Corpus: `/Volumes/DriveG/Download/karaoke/kuma-assets/NCN` (real on-disk files)

## Method and totals

The ignored `real_songs_parse` test was extended to report cursor shortfalls,
message-prefix buckets, and up to five `folder/id` samples per bucket. `.emk`
names are skipped without being opened or decoded. No `.emk` file was found in
this run.

Exact command run:

```text
TMPDIR=/private/tmp KUMA_NCN_ROOT=/Volumes/DriveG/Download/karaoke/kuma-assets/NCN cargo test -p kuma-desktop real_songs_parse -- --ignored --nocapture
```

The output was captured in `/private/tmp/t-n3-final.log` during the run.

| Result | Songs |
| --- | ---: |
| Listed | 77,313 |
| Parsed | 43,772 |
| Failed | 33,541 |
| EMK skipped | 0 |
| Cursor shortfall: needs more than 3 trailing lines | 85 |
| Cursor shortfall: not exactly absorbable by a trailing suffix | 26,687 |
| Other failure kinds | 6,769 |

The 26,687 non-absorbable cursor shortfalls are kept separate from the 85
known line-cap cases: the survey cannot establish a common byte-level cause
for them from the parser error alone.

## Cursor shortfall: more than three trailing lines — 85 songs

Samples: `1/13820`, `1/14100`, `2/23201`, `2/23669`, `2/23678`.

Recommendation: accepted, archive-quality sub-format or corruption, not
pursued. This is below the 500-song threshold and there is no demonstrated
common byte-level cause.

## Cursor shortfall: not absorbable by a trailing suffix — 26,687 songs

Samples: `0/00006`, `0/00011`, `0/00013`, `0/00014`, `0/00015`.

Recommendation: no T-N4 recommendation from this survey. The failures are
large in count, but the available error only gives the cursor/lyric count
delta; it does not establish a safe common byte-level repair. Do not guess
timing or weaken the three-line cap.

## File-read errors — 5,441 songs

Message-prefix bucket: `No such file or directory (os error 2)`.

Samples: `0/000560`, `0/000561`, `0/000562`, `0/000563`, `0/000564`.

Byte-level inspection of these samples found the song files as uppercase
`*.MID` (for example `000560.MID`), while the survey read path reconstructs
`*.mid`. The file contents begin with the normal `MThd` bytes; this bucket is
therefore a case-sensitive path-resolution failure, not evidence that the MIDI
payload is malformed.

Recommendation: recommend T-N4 to preserve or resolve the actual on-disk MIDI
filename case, using the same safe case-insensitive lookup model as T-N1's
lyrics/cursor companions. The bucket is over 500 songs and has a clear
byte/name-level cause.

## Non-MIDI song header — 1,165 songs

Message-prefix bucket: `invalid Standard MIDI File: invalid midi: not a midi file`.

Samples: `0/03700`, `0/03702`, `0/03704`, `0/03706`, `0/03710`.

All five sampled `.mid` files begin with a four-byte `Lock` or `Good` marker,
followed by a six-byte header payload and `MTrk`; they do not begin with the
standard `MThd` marker. These are not `.emk` files and no encrypted format was
decoded or reverse-engineered.

Recommendation: recommend T-N4 to investigate a narrowly scoped, explicit
legacy-wrapper adapter for the observed `Lock`/`Good` byte signatures. Do not
implement that adapter in T-N3; require more corpus-wide validation and tests
before accepting it. The bucket is over 500 songs with a clear byte-level
signature.

## Lyric header too short — 156 songs

Message-prefix bucket: `invalid NCN data: lyric file must contain title, artist, key, and separator lines`.

Samples: `2/20001`, `A/A010490`, `A/A011044`, `A/A011337`, `A/A011984`.

The sampled `.lyr` files are visibly shorter than the required four-line
title/artist/key/separator header (for example `2/20001` is only three bytes).

Recommendation: accepted, archive-quality sub-format or corruption, not
pursued. This is below the 500-song threshold.

## Invalid SMF format — 5 songs

Message-prefix bucket: `invalid Standard MIDI File: invalid midi: invalid midi header caused by: invalid midi: invalid smf format`.

Samples: `1/10227`, `5/54150`, `B/B002863`, `B/B004551`, `B/B00879`.

Recommendation: accepted, archive-quality sub-format or corruption, not
pursued. This is below the 500-song threshold.

## Invalid SMF integer — 1 song

Message-prefix bucket: `invalid Standard MIDI File: invalid midi: invalid midi header caused by: invalid midi: failed to read the expected integer`.

Sample: `9/93179`.

Recommendation: accepted, archive-quality sub-format or corruption, not
pursued. This is below the 500-song threshold; only one sample exists.

## Truncated SMF chunk header — 1 song

Message-prefix bucket: `invalid Standard MIDI File: invalid midi: invalid midi header caused by: invalid midi: failed to read chunklen caused by: invalid midi: failed to read the expected integer`.

Sample: `7/73914`.

Recommendation: accepted, archive-quality sub-format or corruption, not
pursued. This is below the 500-song threshold; only one sample exists.

## Verification

The extended ignored test passed with the command above:

```text
test player::catalog::tests::real_songs_parse ... ok
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 5 filtered out
```
