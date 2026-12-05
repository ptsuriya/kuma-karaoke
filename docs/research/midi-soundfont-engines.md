# R05 — MIDI and SoundFont engine research

Research date: 2026-12-05. Primary-source document/source review only: none
of these projects was cloned, built, run, linked, or copied into KUMA. CPU and
latency statements are not KUMA measurements.

## FluidSynth

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/FluidSynth/fluidsynth>.
- Reviewed release: [v2.6.3 (cd8b576)](https://github.com/FluidSynth/fluidsynth/releases/tag/v2.6.3), released 2026-11-22; reviewed 2026-12-05.
- Feature observations cite the upstream [wiki](https://github.com/FluidSynth/fluidsynth/blob/master/doc/wiki/index.md), [MIDI parser](https://github.com/FluidSynth/fluidsynth/blob/master/src/midi/fluid_midi.c), and [build configuration](https://github.com/FluidSynth/fluidsynth/blob/master/CMakeLists.txt).

### Relevant features/files

| Upstream source | Finding relevant to KUMA |
| --- | --- |
| [Wiki feature list](https://github.com/FluidSynth/fluidsynth/blob/master/doc/wiki/index.md) | Cross-platform real-time synth with SoundFont 2, **SoundFont 3** (Vorbis-compressed SF2), MIDI-file playback, audio-file rendering, and shared-library embedding. |
| [synth API](https://github.com/FluidSynth/fluidsynth/blob/master/include/fluidsynth/synth.h) | Accepts MIDI channel events, renders caller buffers, and exposes CPU load. It cautions that larger render chunks worsen live-event timing granularity. |
| [MIDI parser](https://github.com/FluidSynth/fluidsynth/blob/master/src/midi/fluid_midi.c) | Retains timed Text (FF 01) and Lyric (FF 05) meta-events and the player supports a callback. The default synth handler ignores them: this is event delivery, not karaoke rendering. |
| [CMake](https://github.com/FluidSynth/fluidsynth/blob/master/CMakeLists.txt) | Builds shared object/DLL by default; has CoreAudio/CoreMIDI on Darwin and WASAPI/DirectSound/WaveOut/WinMIDI on Windows; optional threading/OpenMP can parallelise voice work. |

### Reusable libs/modules/algorithms

- If needed, use only the supported C API behind a small Rust FFI adapter; do
  not copy or statically embed its source.
- KUMA owns the tempo map, lyric/Text capture, legacy encoding policy, Thai
  Unicode normalisation, display tokens, and phrase-end detection. A .kar is a
  Standard MIDI File convention with timed metadata, not a synth feature.
- Construct the synth and load SF2/SF3 on a preparation worker. The callback
  renders only prepared state into host-owned fixed buffers.

### License

The actual upstream [LICENSE](https://github.com/FluidSynth/fluidsynth/blob/master/LICENSE)
is **GNU Lesser General Public License v2.1 or later**. Its section 6 permits a
work using the library under the distributor's own terms when conditions are
met, and names a suitable shared-library mechanism: run-time use with an
interface-compatible user-modified replacement. The upstream
[Licensing FAQ](https://github.com/FluidSynth/fluidsynth/blob/master/doc/wiki/LicensingFAQ.md)
states the practical form: ship a separate .so/DLL, allow independent
replacement/upgrade, and release FluidSynth modifications under LGPL.

Therefore LGPL dynamic linking does **not** require relicensing KUMA's host
under LGPL, but it still requires LGPL notices/copy and the licence's
distribution conditions. This is why docs/PLAN.md proposes FluidSynth only as a
**dynamically linked FFI fallback**, never a statically linked Direct
dependency. This is an engineering summary, not legal advice; review the
shipping path with counsel.

### Maintenance status

v2.6.3 was released on 2026-11-22 and the current upstream build configuration
also identifies 2.6.3. This is maintenance evidence, not an ABI, security, or
performance guarantee. Pin a reviewed release and monitor advisories rather
than consume master.

### macOS ARM64 + Windows x64 compatibility

Darwin CoreAudio/CoreMIDI and Windows WASAPI/DirectSound/WaveOut/WinMIDI build
options are source evidence that the project targets those platforms. They do
not prove KUMA's Rust ABI, signing, device permission, or glitch-free result.
Package and test a separate libfluidsynth/DLL on macOS ARM64 and Windows x64.

### Runtime deps

The fallback needs a compatible external shared FluidSynth library and a
user-licensed SF2/SF3. Optional backend dependencies include PortAudio, SDL3,
ALSA/JACK/PipeWire, libsndfile and OpenMP. Keep CPAL as KUMA's output boundary.

### Latency/perf notes

FluidSynth is a real-time wavetable synth and reports synth CPU load, but no
source establishes KUMA's CPU, underrun, or seamless-transition target. Cost
depends on font size, polyphony, effects, sample rate, interpolation and period
size. Smaller periods improve event timing but reduce deadline margin; optional
parallel rendering must be measured for jitter as well as average CPU. Never
load fonts, create synths, or call blocking drivers from KUMA's callback.

### Integration complexity

Medium-high: package/version a dynamic library on both platforms; define FFI
ownership/error conversion; test ABI; and fulfil LGPL conditions. Keep the
adapter small so this is a fallback boundary.

### Known limitations

- No Thai lyric UI, .kar metadata model, Unicode/legacy encoding policy, phrase
  protection, or scoring timeline is supplied.
- KUMA must capture/normalise/schedule Text and Lyric events; the default synth
  path ignores them.
- SoundFonts have separate copyright/licences and resource costs.
- Nothing upstream proves KUMA's no-underrun, dual-deck, or gapless target.

### Recommended integration strategy

Do not start with FluidSynth. Define a MidiRenderer boundary and keep the whole
MIDI/lyric timeline in KUMA. Load a separately packaged, replaceable FluidSynth
shared library only when measured SF3/compatibility needs cannot be met by the
primary renderer. Use KUMA's final lyric/reference-note end, not merely MIDI
end-of-track, to protect the singer's final phrase.

### Classification

**Direct dependency — dynamically linked FFI fallback only.** No static
linking or source reuse.

## SpessaSynth

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/spessasus/SpessaSynth>.
- Reviewed release: [v4.4.0 (1f95f3a)](https://github.com/spessasus/SpessaSynth/releases/tag/v4.4.0), released 2026-10-26; reviewed 2026-12-05.
- The moving app branch is used only for its [README](https://github.com/spessasus/SpessaSynth/blob/master/README.md) and [package manifest](https://github.com/spessasus/SpessaSynth/blob/master/package.json). Its README states that the actual SF2/DLS/MIDI library and browser wrapper are separate spessasynth_core and spessasynth_lib projects.

### Relevant features/files

| Upstream source | Finding relevant to KUMA |
| --- | --- |
| [App README](https://github.com/spessasus/SpessaSynth/blob/master/README.md) | TypeScript GUI MIDI player/editor, not a small native engine. It explicitly advertises MIDI Lyrics, Kar Lyrics, ASS subtitles, and SF2-to-SF3 compression/export. |
| [spessasynth_core](https://github.com/spessasus/spessasynth_core) | Its underlying parser/synth library documents SF2/SF3 (Ogg Vorbis)/DLS handling, regular MIDI plus .kar lyrics, and raw lyrics intended for caller-selected decoding. |
| [spessasynth_lib](https://github.com/spessasus/spessasynth_lib) | Browser/WebAudio wrapper supports AudioWorklet/WorkerSynth paths; it is not a Rust/CPAL callback implementation. |
| [package manifest](https://github.com/spessasus/SpessaSynth/blob/master/package.json) | Dependencies include spessasynth_core, spessasynth_lib, fflate, jszip, mediabunny, and WASM media encoders. |
| [v4.4.0 release](https://github.com/spessasus/SpessaSynth/releases/tag/v4.4.0) | Describes split live/offline renderers and multithreaded export, but no KUMA-comparable native callback benchmark. |

### Reusable libs/modules/algorithms

- Treat the public app as a behavioural/UI reference for lyric highlighting,
  subtitle modes and karaoke controls; do not copy its code into KUMA.
- Independently retain raw meta-event bytes and tick order, recognise
  Soft-Karaoke-style Text headers, decode deliberately, then make Thai Unicode
  display tokens and absolute frame times from the tempo map.
- Raw-lyric support shows that .kar can contain non-UTF-8 text. It does not
  prove Thai correctness: test Thai combining marks, wrapping, font fallback,
  and actual source encodings with owned fixtures.

### License

The actual app [LICENSE](https://github.com/spessasus/SpessaSynth/blob/master/LICENSE)
is **Apache License 2.0**. It permits distribution/derivatives subject to
retaining licence/notice material and marking modified files, and includes its
patent terms. It grants no right to bundled fonts, media, dependencies, or
assets. This ticket selects no reuse; it remains research evidence until a
separate decision examines exact split-library versions/licences.

### Maintenance status

v4.4.0 was released 2026-10-26 and the repository's current package version
continues beyond that release. This is maintenance evidence, not a compatibility
promise. A future adoption must audit/pin spessasynth_core and spessasynth_lib,
not this app alone.

### macOS ARM64 + Windows x64 compatibility

The README advertises a Windows x64 standalone build but says standalone does
not yet support macOS. Its ZIP/Node edition runs where Node and a supported
browser run, making macOS ARM64 plausible but not an advertised native
standalone target. Neither path proves native Tauri/CPAL performance.

### Runtime deps

It needs a browser/WebAudio environment or Node local edition, the dependency
graph named in its package manifest, and a SoundFont. That surface is much
larger than the planned Rust renderer and is mismatched to the native
real-time path.

### Latency/perf notes

The README warns that Chromium has a 4 GB memory limit and high-polyphony banks
need a capable computer; it recommends Firefox for local edition. AudioWorklet
and worker paths can isolate browser work, but there is no upstream CPU %,
underrun, callback deadline, or macOS/Windows native metric. Browser/WebAudio
behaviour is not dual-deck latency proof.

### Integration complexity

High for native KUMA: direct adoption introduces Node/browser/WebAudio and its
package graph without satisfying the Rust callback contract. A web companion
would be a separate architecture decision.

### Known limitations

- Advertised MIDI/Kar support does not prove Thai .kar encoding, normalisation,
  phrase protection, or KUMA scoring semantics.
- The app delegates parser/synth functionality to separate repositories.
- macOS has no advertised standalone release.
- SF3 capabilities do not remove SoundFont asset licensing or memory limits.

### Recommended integration strategy

Use SpessaSynth only as a UI/format-behaviour reference. Implement and test
KUMA's own lyric timeline and renderer. If a web helper is later considered,
research exact split-library releases independently; do not add them to native
audio by implication.

### Classification

**UI/UX reference only.** Apache-2.0 could permit later reviewed reuse, but
this application is not KUMA's native MIDI/SoundFont engine.

## rustysynth

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/sinshu/rustysynth>.
- Reviewed release: [v1.3.8 (8aa60af)](https://github.com/sinshu/rustysynth/releases/tag/v1.3.8), released 2026-10-20; reviewed 2026-12-05.
- The immutable [docs.rs source manifest for 1.3.8](https://docs.rs/crate/rustysynth/1.3.8/source/Cargo.toml) is the package pin; main links are documentation only.

### Relevant features/files

| Upstream source | Finding relevant to KUMA |
| --- | --- |
| [README](https://github.com/sinshu/rustysynth/blob/main/README.md) | Pure-Rust SoundFont MIDI synth, ported from MeltySynth; claims real-time/offline use, standard MIDI, dynamic tempo changes, and standard-library-only dependencies. |
| [crate manifest](https://github.com/sinshu/rustysynth/blob/main/rustysynth/Cargo.toml) | Version 1.3.8, MIT declaration, and no dependencies. The licence file remains legal authority. |
| [SF sample-data reader](https://docs.rs/crate/rustysynth/1.3.8/source/src/soundfont_sampledata.rs) | Supports SF2 PCM sample data; detects OggS SF3 data and returns UnsupportedSampleFormat. SF3 is explicitly unsupported. |
| [MIDI parser](https://docs.rs/crate/rustysynth/1.3.8/source/src/midifile.rs) | Retains End-of-Track and tempo metadata but discards other meta-events, including Text/Lyric. It cannot provide .kar/Thai lyric timing. |
| [LICENSE.txt](https://github.com/sinshu/rustysynth/blob/main/LICENSE.txt) | Primary upstream MIT licence for RustySynth/MeltySynth code. |

### Reusable libs/modules/algorithms

- Select the published crate as primary SF2-renderer candidate behind KUMA's
  MidiRenderer adapter. Keep tempo maps, transitions, lyric model, device
  output and scoring outside it.
- Load/validate SF2, create renderer/sequencer, and allocate output buffers on
  a preparation worker. On stop/handoff send all-notes-off and reset
  sustain/controllers/program state as A04 requires.
- Parse .kar/SMF Text and Lyric metadata separately (for example through the
  planned midly layer), retain raw bytes/ticks, and make a Thai Unicode lyric
  timeline before playback. Extension alone does not guarantee UTF-8 or lyric
  API support.

### License

**Verified MIT.** The upstream [LICENSE.txt](https://github.com/sinshu/rustysynth/blob/main/LICENSE.txt)
starts “MIT License”, grants use/copy/modify/distribute/sublicense/sell rights,
and requires the copyright and permission notice in copies or substantial
portions. The immutable [1.3.8 crate manifest](https://docs.rs/crate/rustysynth/1.3.8/source/Cargo.toml)
also declares MIT. Preserve the notice in KUMA's third-party licence inventory;
the grant does not cover a SoundFont or song content.

### Maintenance status

v1.3.8 was released 2026-10-20 and the repository has recent activity/issues,
but no enterprise support/SLA signal. Treat it as a lightweight active
candidate: pin 1.3.8/checksum, review advisories/changelogs before upgrades,
and preserve the fallback boundary.

### macOS ARM64 + Windows x64 compatibility

Pure Rust with no native dependency/FFI gives source-portability evidence for
KUMA's macOS ARM64 and Windows x64 Rust targets. It is not a prebuilt binary or
real-device audio guarantee: CPAL/device permissions and SoundFont CPU are
outside this crate. Compile the lockfile on both CI targets and measure actual
devices.

### Runtime deps

The manifest contains no non-std dependency. KUMA still needs an application
SF2 asset, its own MIDI/lyric parser, CPAL output, and asset/error policy. The
crate supplies no SoundFont, device output, SF3 decoder, or Thai lyric UI.

### Latency/perf notes

The README's real-time claim and caller-owned render buffers fit a prepared
callback design, but no upstream CPU benchmark, allocation guarantee, polyphony
limit, or underrun metric exists. Cost depends on font size, voices, effects,
sample rate and callback frames. Create state/buffers before playback and
validate KUMA's assert_no_alloc test plus real-device CPU/underrun metrics; an
example is not hard-real-time proof.

### Integration complexity

Low-medium: one MIT Rust crate behind an adapter. Remaining work is intentional
KUMA work—SF3 routing, untrusted-file limits, lyric extraction/Thai display,
frame scheduling, and deterministic controller cleanup.

### Known limitations

- SF3 is explicitly unsupported; provide SF2 or route an SF3 requirement to
  dynamically linked FluidSynth.
- Text/Lyric metadata is discarded, so it cannot power .kar lyric timing or
  Thai display.
- No published allocation/performance contract proves KUMA's target.
- Recent issues report malformed MIDI/SoundFont panic/resource-exhaustion
  concerns; apply size/structure limits and test failures before accepting
  untrusted files.

### Recommended integration strategy

Use rustysynth 1.3.8 as the primary **SF2** renderer for A04. Keep raw
meta-event/tick/tempo-map lyric data in KUMA, preload deck state off-thread,
render only prepared state into fixed callback buffers, and reset MIDI state at
handoff. Measure 100 MIDI-to-MIDI and MIDI-to-audio transitions on macOS ARM64
and Windows x64. If SF3, malformed-input behaviour, or measured CPU/underruns
miss the target, activate separately packaged dynamic FluidSynth.

### Classification

**Direct dependency (primary candidate).** MIT and the pure-Rust,
dependency-free surface fit the planned stack, subject to measurements and the
SF2-only boundary.

## R05 comparison and decision boundary

| Criterion | FluidSynth | SpessaSynth | rustysynth |
| --- | --- | --- | --- |
| SF2 / SF3 | SF2 and documented SF3 | App/core advertise SF2/SF3/DLS | SF2; SF3 explicitly rejected |
| .kar / lyric timing | Parser/callback can deliver timed Text/Lyric; host owns UI | Advertises MIDI/Kar lyrics and raw decoding; Thai still needs tests | Discards Text/Lyric; host parser required |
| CPU evidence | Real-time synth, CPU-load API, optional parallelism; no KUMA benchmark | Browser worker/WebAudio and memory caveats; no native benchmark | Real-time claim/caller buffers; no CPU/allocation benchmark |
| Licence / role | LGPL-2.1-or-later, external dynamic-FFI fallback only | Apache-2.0, UI/UX reference only | MIT, primary direct dependency candidate |

Decision: implement the whole MIDI/Thai-lyric timeline independently; start
with rustysynth for SF2; never claim Thai .kar correctness without owned corpus
tests; retain FluidSynth only as replaceable dynamic FFI fallback when its SF3
support or compatibility is needed. SoundFont licensing is a separate asset
decision in every path.

