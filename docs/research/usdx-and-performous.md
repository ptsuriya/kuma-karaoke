# R03 — UltraStar Deluxe (USDX) and Performous research

Research date: 2026-12-05. This is a source/document review only: neither
project was cloned, built, run, linked, nor copied into KUMA. URLs point to
upstream GitHub files or upstream documentation. “Reference” below means an
independent reimplementation guided by observed behavior, not a translation or
port of upstream code.

## UltraStar Deluxe (USDX)

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/UltraStar-Deluxe/USDX>.
- Release reference: [v2026.11.0, commit `6e15a47`](https://github.com/UltraStar-Deluxe/USDX/releases/tag/v2026.11.0), released 2026-11-07; research was performed on 2026-12-05. The source observations below are from the upstream `master` branch, not an assertion that it is bit-for-bit the release tag.
- Related format specification: [UltraStar Format repository](https://github.com/UltraStar-Deluxe/format), whose unversioned format document identifies UltraStar as a timed-text karaoke format and calls out USDX and Performous as consumers.

### Relevant features/files

| Upstream file/document | Relevant finding for KUMA |
| --- | --- |
| [README.md](https://github.com/UltraStar-Deluxe/USDX/blob/master/README.md) | The game supports up to six singers, evaluates pitch and rhythm, supports themes/party play and multiple audio/video formats, and documents macOS song/config locations. |
| [COMPILING.md](https://github.com/UltraStar-Deluxe/USDX/blob/master/COMPILING.md) | Build/runtime boundary and required libraries; useful for identifying the weight of the full application, not as a KUMA dependency list. |
| [`src/base/USong.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/USong.pas) and [`src/base/UNote.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/UNote.pas) | Song ingestion and beat/note timing boundary for the UltraStar text format. Reimplement parsing against the separate specification and fixtures, not these GPL files. |
| [`src/base/URecord.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/URecord.pas) | Microphone pitch detector: AMDF/CAMDF selection after a volume threshold; the current implementation uses a 4096-sample analysis window and decimates high sample-rate input to keep the window roughly 85–93 ms. |
| [`src/base/USingNotes.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/USingNotes.pas) and [`src/base/USingScores.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/USingScores.pas) | Singing-note and score presentation boundaries. Treat their scoring/UI behavior as reference only; do not reuse their GPL Pascal code. |
| [`src/base/UTextEncoding.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/UTextEncoding.pas) and [`src/base/UUnicodeUtils.pas`](https://github.com/UltraStar-Deluxe/USDX/blob/master/src/base/UUnicodeUtils.pas) | Unicode/text-decode boundary. This establishes that USDX handles Unicode song data, but is not proof of Thai shaping or grapheme-safe rendering. |
| [UltraStar file-format v2 specification](https://github.com/UltraStar-Deluxe/format/blob/main/The%20UltraStar%20File%20Format%20(v2).md) | The project specification for headers, note records, timing and UTF-8/no-BOM text rules. The specification repository is MIT, but KUMA must separately preserve its notice if it ever vendors specification text/examples. |

**Pitch, scoring, and format observations.** USDX compares a live pitch/rhythm
performance with scheduled song notes; its README describes that product
behavior. The maintainer statement above identifies CAMDF (a cumulative
average magnitude-difference pitch detector) for current microphone-pitch
estimation. The UltraStar song file is UTF-8 text without a BOM: metadata lines start with `#`,
note records use `:` (normal), `*` (golden), or `F` (freestyle), `-` marks a
sentence break, and `E` ends the song. A note record carries start beat,
duration, MIDI-like pitch and lyric text. Tempo/BPM plus `#GAP` translate its
beat coordinates to playback time; parsers must implement the current
specification's details and error cases rather than relying on this summary.

### Reusable libs/modules/algorithms

- **No USDX module/library is reusable in KUMA.** Its Pascal files are GPL
  application source and have no approved file-level reuse review.
- **Algorithm reference only:** use CAMDF/AMDF as one benchmark candidate for a
  separately selected or independently implemented detector. Define an
  interface such as `PitchFrame { time, hz, confidence }`; run it off the
  real-time output callback; test it with deterministic recorded fixtures;
  compare latency/accuracy against the candidates researched in R07/R08.
- **Format interoperability:** independently implement an UltraStar `.txt`
  importer from the [MIT format specification](https://github.com/UltraStar-Deluxe/format/blob/main/LICENSE), rejecting/diagnosing a BOM per the v2 spec and testing legacy input policy separately, with UTF-8, Thai combining-mark, timing and duet fixtures. This is specification-driven interoperability, not copied USDX parser code.
- **Scoring reference:** retain the product ideas—per-note time/pitch coverage,
  special note classes, line aggregation and a final score—but design KUMA's
  documented scoring policy independently. In particular, preserve the KUMA
  guardrail that transition/bridge audio is excluded from automatic Contest
  Mode scoring.

### License

The upstream [`LICENSE`](https://github.com/UltraStar-Deluxe/USDX/blob/master/LICENSE)
is the **GNU General Public License, version 2** text. Its application notice
allows GPLv2 “or later” for a program only where the copyright holder places
that notice; the repository's licence file itself is GPLv2. GPLv2 requires a
distributed derivative/whole containing GPL code to be licensed as a whole
under GPLv2 terms. Therefore KUMA must not copy, translate, statically or
dynamically link USDX code into its intended non-GPL application without a
separate upstream permission and licence review. The CAMDF algorithm name does
not make the USDX implementation reusable; the linked maintainer discussion
says the algorithm is public-domain licensed, but a fresh implementation still
needs provenance and validation.

### Maintenance status

Active as of the research date: the upstream releases page names v2026.11.0
(2026-11-07) and its notes include score persistence, macOS/Linux sound, Unicode
metadata, Windows build and dependency updates. The
[release page](https://github.com/UltraStar-Deluxe/USDX/releases/tag/v2026.11.0)
also reports commits after the release. This demonstrates current maintenance,
not an API/support promise or a reason to track `master` unpinned.

### macOS ARM64 + Windows x64 compatibility

- **macOS ARM64:** upstream supports macOS and maintains a macOS build path,
  but the reviewed release page does not prove an Apple-Silicon artifact or
  microphone latency for every external library. Treat ARM64 build/device
  input as a KUMA acceptance test, not transferred proof.
- **Windows x64:** the release notes explicitly include a Windows 64-bit build
  transition and Windows DLL updates. That is distribution evidence for USDX,
  not compatibility proof for a Rust/Tauri integration.
- KUMA targets both platforms independently via its `macos-14` and
  `windows-latest` CI matrix plus real-hardware audio measurements.

### Runtime deps

The upstream compile guide lists Free Pascal 3.0+, SDL2/SDL2_image, FFmpeg
4.0–9.0, SQLite 3, PortAudio, Lua 5.1–5.5 and fonts; BASS is Windows-only
unless configured out. OpenCV (webcam) and projectM (visualisation) are
optional. These are dependencies of a complete GPL Pascal game, not components
to introduce into KUMA. The full stack would also add an incompatible audio
ownership model beside the planned CPAL/symphonia/rustysynth engine.

### Latency/perf notes

CAMDF is a windowed microphone-analysis workload and therefore introduces an
analysis-window/hop trade-off: shorter windows/hops update faster but reduce
low-frequency stability; longer ones improve resolution but increase scoring
delay. USDX publishes no portable callback deadline, buffer size, round-trip
latency, underrun rate, or ARM64/Windows x64 measurement in the reviewed
materials. KUMA must timestamp input frames against its engine clock, keep
detector/score work off the output callback, and measure detector CPU,
end-to-end input latency and score stability on both target systems.

### Integration complexity

**High and inappropriate as an integration.** The project is a Pascal game
with SDL/FFmpeg/PortAudio/Lua and platform packaging conventions. Porting or
embedding its pitch, score, parser or UI code would bring GPL obligations,
language/runtime boundaries and real-time-risk review. A clean-room,
specification-based importer and a separately benchmarked detector have medium
implementation complexity but preserve KUMA's Rust architecture.

### Known limitations

- UltraStar `.txt` is beat-grid based; it is not a complete grapheme-layout or
  phonetic model. Thai has no mandatory spaces between words and uses combining
  marks, so one “syllable” token cannot be assumed to equal one Unicode code
  point or visible grapheme.
- Legacy files can use BOMs, old encodings, incomplete/malformed tags and
  implementation-specific extensions. Preserve original bytes/metadata for
  diagnostics and normalise accepted text explicitly to UTF-8.
- A pitch target scores sung F0, not lyric correctness, diction, breath,
  timing feel, harmony selection or microphone bleed robustness.
- The released game proves neither KUMA's callback safety nor seamless
  MIDI-to-audio transition behavior; those require KUMA's own offline and
  real-device tests.

### Recommended integration strategy

Use USDX as an **algorithm and file-format reference** only. Implement a
strict, isolated `.txt` importer from the MIT specification into KUMA's own
neutral song model; keep raw-import diagnostics; use grapheme-aware UTF-8
rendering (for Thai, cluster-safe segmentation and a font fallback coverage
test); and create an independently designed pitch/scoring service behind
offline fixtures. Do not adopt the Pascal application, its audio stack, code,
assets or themes. Do not claim CAMDF performance until KUMA measures it.

### Classification

**Algorithm reference.** GPLv2 upstream application code is not a Direct
dependency or Authorized code reuse candidate. The separately licensed format
specification may guide an independent importer after its own notice/provenance
check; that does not change USDX's classification.

## Performous

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/performous/performous>.
- Release reference: [Performous 1.3.1, commit `83cccd5`](https://github.com/performous/performous/releases/tag/1.3.1), released 2024-02-09; research was performed on 2026-12-05. Source observations refer to upstream `master` and must be pinned to a specific commit before any future comparison test.
- The upstream [README](https://github.com/performous/performous/blob/master/README.md) states that current CI/builds cover Windows (MSVC/MSYS2), macOS, Linux distributions and AppImage, with weekly beta builds from `master`.

### Relevant features/files

| Upstream file/document | Relevant finding for KUMA |
| --- | --- |
| [README.md](https://github.com/performous/performous/blob/master/README.md) | A karaoke/band/dance game with scoring; it declares UltraStar, Frets on Fire and StepMania format support and cross-platform build targets. |
| [`game/analyzer.cc`](https://github.com/performous/performous/blob/master/game/analyzer.cc) and [`analyzer.hh`](https://github.com/performous/performous/blob/master/game/analyzer.hh) | Pitch analysis uses an FFT, Hamming window, bounded frequency range (45–5000 Hz), phase-difference frequency estimation, harmonic grouping/fundamental selection, temporal smoothing, and a tone selection step. This is an inspectable algorithm reference, not reusable code. |
| [`game/song.hh`](https://github.com/performous/performous/blob/master/game/song.hh), [`game/song.cc`](https://github.com/performous/performous/blob/master/game/song.cc), and [`game/songparser-txt.cc`](https://github.com/performous/performous/blob/master/game/songparser-txt.cc) | Parser topology covers TXT/UltraStar, XML, INI-with-MIDI and SM; the TXT parser reads metadata headers plus normal/rap/freestyle/golden/golden-rap notes and B/P/E records. |
| [`game/notes.cc`](https://github.com/performous/performous/blob/master/game/notes.cc) and [`game/player.cc`](https://github.com/performous/performous/blob/master/game/player.cc) | Scoring boundary: a note score combines a type multiplier, pitch-power factor and overlap duration; golden/golden-rap notes have a 2× multiplier, then player totals aggregate the note results. |
| [`game/audio.cc`](https://github.com/performous/performous/blob/master/game/audio.cc) | Audio engine boundary, useful only for architecture/performance study; do not inherit it into the Rust callback path. |
| [Songs wiki](https://github.com/performous/performous/wiki/Songs) | Documents support for UltraStar (singing), Frets on Fire (singing/instruments), and StepMania (dance); documents recursive mixed-format discovery, `notes.mid` discovery, and conventional media filenames. |
| [Build wiki](https://github.com/performous/performous/wiki/Building-and-installing-from-source) and [CMakeLists.txt](https://github.com/performous/performous/blob/master/CMakeLists.txt) | Dependency and packaging surface. The build guide lists audio, graphics, media, Unicode/text and optional feature dependencies, demonstrating that this is a full C++ game rather than an embeddable library. |

**Pitch and scoring observations.** `Analyzer` processes buffered input in
overlapping FFT windows, restricts analysis to useful vocal frequencies, finds
spectral peaks, uses phase change between hops to refine frequency, attempts
to match harmonics to a fundamental, and merges tones with the previous result
for stability. The analyzer header uses a 1024-sample FFT and default 200-sample
step. `notes.cc` scores target overlap using note type, pitch power and duration
(with golden/golden-rap at 2×), while `player.cc` aggregates player results.
KUMA may use the *architecture* of timestamped detector output → target-note
comparison → presentation, but must define its own Contest Mode formula and
test it rather than claim byte-for-byte compatibility.

### Reusable libs/modules/algorithms

- **No Performous source module is selected for reuse.** The application is
  GPLv2-or-later, and its `LICENSE.md` says that only some parts may be more
  liberal, directing readers to per-part licence records. A file-specific
  licence audit would be required even for a small future candidate.
- **Algorithm reference:** benchmark a separately implemented FFT peak/
  harmonic pitch estimator against a public-domain/MIT/permissive detector
  selected in R07/R08. Preserve the useful design constraints observed in
  `Analyzer`: bounded search range, confidence/noise thresholds, overlap,
  smoothing and a stable per-frame result.
- **Architecture reference:** retain asynchronous input analysis and a neutral
  song representation. Do not reuse its game/audio/UI stack or dependency
  graph.
- **Format reference:** KUMA can independently import UltraStar `.txt`; defer
  Frets on Fire MIDI and StepMania support until their format/licence and
  product need are separately reviewed. Format support in Performous is not a
  licence grant for its parser.

### License

The upstream [`LICENSE.md`](https://github.com/performous/performous/blob/master/LICENSE.md)
states: “Performous is GNU GPLv2 or later,” while warning that some parts may
have more liberal licences and directing readers to `docs/license` and
`docs/Authors.txt` for per-part details. GPLv2-or-later means KUMA cannot copy,
translate, link, or distribute the application/source-derived components in
its intended non-GPL product without a separate permission and a precise
file-level licence review. This claim is based on the upstream licence file,
not GitHub's repository badge.

### Maintenance status

The latest stable release observed is [1.3.1](https://github.com/performous/performous/releases/tag/1.3.1)
(2024-02-09, `83cccd5`). The README still advertises weekly `master` beta
builds and Windows/macOS builds, while the source/build wiki and open GitHub
work continue to exist. That is evidence of an active development channel,
but stable release cadence is materially older than USDX and no security,
latency or API-support commitment is implied. Pin any future research to a
commit rather than relying on a moving branch.

### macOS ARM64 + Windows x64 compatibility

- **macOS ARM64:** the README says macOS builds exist, but its current CMake
  presets explicitly name macOS x64 rather than ARM64. It additionally warns that
  macOS users may need to launch the executable inside the app bundle for
  microphones. Treat native ARM64, signing, device permission and input
  latency as unverified for KUMA.
- **Windows x64:** upstream explicitly builds on Windows through MSVC and
  MSYS2. This is strong product build evidence, but it does not prove a
  library ABI, latency or packaging fit for a Tauri/Rust app.
- KUMA must test its own source choices on both OS/architecture targets; it
  must not shell out to or embed the Performous application.

### Runtime deps

The upstream build guide's minimum Linux package set includes CMake/toolchain,
OpenBLAS, FFTW3, ICU, libepoxy, SDL2, FreeType, Pango, librsvg, libxml++,
FFmpeg libraries, JPEG, PortAudio, GLM, Boost, nlohmann-json, aubio and fmt.
PortMidi, OpenCV, cpprestsdk, gettext and test tooling are optional depending
on features. This sizeable C++/SDL/PortAudio/FFmpeg/aubio/ICU/Pango graph is
appropriate evidence against direct integration: KUMA already has a smaller
Rust-native intended audio stack and must evaluate any individual library under
its own licence ticket.

### Latency/perf notes

The source makes the detection work explicit: FFT size/hop, windowing, peak
and harmonic analysis, plus smoothing, all cost CPU and introduce look-ahead/
window latency. `Analyzer`'s own guard recommends its processing step be below
one quarter of FFT size. The Songs wiki example uses 44.1 kHz and 512 playback
frames and an `audio/round-trip` value of 0.16 seconds, but that is an example
configuration—not a guarantee, benchmark or KUMA target. The project publishes
no current macOS ARM64/Windows x64 detector CPU, callback deadline, underrun or
round-trip test result in the reviewed materials. KUMA should run capture
analysis in a worker/preparation path and send timestamped, bounded frames to
the scorer; never allocate/lock/I-O/log on the output callback.

### Integration complexity

**High for direct integration; medium as a reference.** Performous combines a
C++ game, CMake platform build, SDL/OpenGL rendering, FFmpeg media, PortAudio,
aubio, ICU/Pango text, several song formats and optional web/controller
features. Adopting it would duplicate KUMA's native engine and UI boundaries,
create GPL exposure, and make macOS/Windows packaging and real-time ownership
harder. An independently built detector/scorer and a narrow format importer are
tractable when guarded by deterministic fixtures.

### Known limitations

- The FFT/harmonic method can be confused by accompaniment bleed, multiple
  singers, octaves/harmonics, noisy microphones and poor gain calibration; it
  needs confidence/no-voice handling and real-device calibration tests.
- Its documented format breadth does not make every imported format suitable
  for KUMA's MIDI/SoundFont and privacy constraints. Do not ingest/sync media
  merely because a reference application can discover it.
- The upstream text stack (ICU/Pango/FreeType) is evidence of mature Unicode
  handling, but neither the reviewed README nor wiki makes a Thai shaping,
  line-break, font-fallback or grapheme-safe scoring claim. KUMA must test Thai
  lyrics (base letters, combining marks, tone marks, no-space word runs and
  fallback fonts) with its own renderer; do not index, truncate or highlight
  by UTF-8 byte or Unicode code-point count.
- Release 1.3.1 also notes Windows UTF-8 no longer needs the Windows beta flag,
  but that is not Thai shaping/fallback proof.
- The older stable release and cross-platform package complexity make it a poor
  source of assumed real-time performance baselines.

### Recommended integration strategy

Use Performous as an **architecture/algorithm reference**: independently
prototype a bounded FFT/harmonic detector behind KUMA's `PitchFrame` interface,
measure it against alternatives, and keep it off the output callback. Build
KUMA scoring from a versioned neutral target-note model, explicitly excluding
transitions and bridge audio from Contest Mode automatic scoring. For lyrics,
make the UltraStar importer UTF-8-first, preserve raw diagnostics, apply a
grapheme-aware Thai-capable renderer, and use goldens covering Thai shaping and
highlighting. Do not link, port, copy from, package, or run Performous as a
KUMA component.

### Classification

**Architecture reference.** Performous's GPLv2-or-later application licence
rules out a Direct dependency and Authorized code reuse by default. Its FFT
pitch pipeline is a valuable independently reimplementable algorithm reference,
but the selected R03 project-level classification is Architecture reference
because the useful lessons span analysis, song ingestion and game boundaries.

## R03 decision summary

Both upstream applications are GPL-family projects verified from their actual
upstream licence files. KUMA may learn from their public behavior, architecture,
algorithms and documented formats, but must not copy/link their code. The
lowest-risk path is: (1) specification-driven UltraStar `.txt` import with
Thai/Unicode fixtures, (2) a KUMA-owned neutral note/scoring model, and (3) a
separately benchmarked, worker-thread pitch detector. No source from USDX or
Performous is authorized for this repository by this ticket.
