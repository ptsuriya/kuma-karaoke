# R07 — DSP and analysis libraries

Research date: 2026-12-05. This is a primary-source document/source review:
none of the projects was cloned, built, linked, or copied into KUMA. In
particular, an upstream capability is not KUMA latency, ARM64, Windows, or
transition-quality proof.

## Signalsmith Stretch

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/Signalsmith-Audio/signalsmith-stretch>.
- Reviewed commit: [`57b93f4e9206a089a45387eaa39bdc9f310d3308`](https://github.com/Signalsmith-Audio/signalsmith-stretch/commit/57b93f4e9206a089a45387eaa39bdc9f310d3308) on `main` (2026-01-24), reviewed 2026-12-05. The upstream presents this repository as a GitHub mirror and has no numbered GitHub release; this commit is the research pin, not an instruction to track a moving branch.
- The reviewed tree contains the public C++ headers in [`include/signalsmith-stretch`](https://github.com/Signalsmith-Audio/signalsmith-stretch/tree/main/include/signalsmith-stretch), CMake configuration, and a separate Web Audio/WASM delivery path.

### Relevant features/files

| Upstream source | KUMA-relevant finding |
| --- | --- |
| [`README.md`](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/README.md) | C++11 polyphonic pitch/time stretcher. It documents multiple-octave pitch shifts, but says time stretching sounds best for the more modest 0.75x--1.5x range. |
| [`include/signalsmith-stretch`](https://github.com/Signalsmith-Audio/signalsmith-stretch/tree/main/include/signalsmith-stretch) | The native header implementation/API to evaluate behind an FFI boundary; this is the only candidate native source surface, not the generated web bundle. |
| [`CMakeLists.txt`](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/CMakeLists.txt) and [`signalsmith-linear`](https://github.com/Signalsmith-Audio/linear) | CMake integration and the required Signalsmith Linear FFT/helper dependency. The README documents optional Accelerate, IPP, and PFFFT speed-up switches. |
| [`web/release/README.md`](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/web/release/README.md) | Official WASM/AudioWorklet distribution. Its API exposes latency and asks callers to schedule ahead; it is evidence of an alternative web delivery, not a KUMA desktop implementation. |

### Reusable libs/modules/algorithms

- The pitch/time-stretch algorithm is the useful candidate for local-audio tempo sync while retaining pitch, or pitch adjustment while retaining duration. It performs **no** beat, key, chord, phrase, lyric, melody, or microphone-voice analysis.
- For DJ BeatMix, an independent KUMA analysis/planning stage must first select a beat/phrase-aligned, harmonically compatible pair. Stretch can then apply only the approved bounded tempo/pitch correction on already prepared Deck B audio; it cannot determine that the mix is musically compatible.
- For MIDI Medley, do not stretch rendered MIDI blindly. Prefer the deterministic MIDI tempo map, bars, note/sustain cleanup, lyrics and reference melody specified by the amendment. Stretch is at most a local-audio adapter for the MIDI-to-audio side of a transition.
- For karaoke protection, the Transition Controller must use KUMA lyric timing, MIDI events and reference melody. Stretch must never be used to shorten an active lyric/final sustained vocal phrase, and it supplies no microphone VAD.

### License

The actual upstream [`LICENSE.txt`](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/LICENSE.txt) is **MIT License** (copyright 2022 Geraint Luff / Signalsmith Audio Ltd.). MIT permits copying/modification/distribution subject to retaining the copyright and permission notice. This verifies that it is not GPL/AGPL; it does not authorize silently vendoring it. Any copied upstream file must retain its notice and be recorded in `docs/LICENSES.md` before shipping.

### Maintenance status

The project has a public `main` branch, active issue/PR tracker, and 116 commits visible in the reviewed repository view. That is activity evidence only. Because the repository is described as a mirror and has no reviewed numbered release, pin a commit and repeat licence/build/performance review before adoption; do not consume a moving branch in KUMA.

### macOS ARM64 + Windows x64 compatibility

The upstream README says it has mostly been tested with AppleClang on Mac and MSVC on Windows, and the C++11/CMake source can be compiled for both target architectures. This is source-level compatibility evidence, not proof of an ARM64 macOS binary, Windows x64 DLL, Rust FFI ABI, device behaviour, or real-time performance. KUMA needs an isolated Phase-0 build and hardware measurement on both targets.

### Runtime deps

Native use needs C++11 compilation, Signalsmith Linear, and a small Rust/C++ ABI wrapper; optional accelerated FFT backends are a later measured build choice, not default KUMA dependencies. The Web release instead needs WebAssembly/AudioWorklet and is not selected for the Tauri desktop engine. Keep `cpal`/the KUMA mixer as output ownership.

### Latency/perf notes

The library is block based (`configure(channels, blockSamples, intervalSamples)`) and has a cheaper preset. Its own Web documentation exposes processing latency and requires advance scheduling; its README says debug builds can be up to 10x slower and recommends optimisation. Prepare/configure/reset instances and their buffers outside the audio callback, use preallocated buffers in the callback/worker handoff, and measure CPU, added latency, artifacts, underruns and transition gaps at intended tempo ratios. It cannot establish sample-accurate scheduling for a network/YouTube source.

### Integration complexity

**Medium-high.** KUMA must pin/version the source, preserve notices, build a stable cross-platform Rust/C++ FFI seam, preallocate/own buffers, provide reset/error/fallback semantics, and measure quality. The algorithm is technically narrow, but it crosses KUMA's Rust real-time boundary and needs deck-aware latency compensation.

### Known limitations

- It is not an analyser: no BPM/beat grid, key/chord, phrase, onset, lyric timing, reference melody, VAD, or singer/Contest Mode logic.
- Sound quality is input- and ratio-dependent; the upstream's 0.75x--1.5x time-stretch guidance is not a karaoke quality guarantee.
- It cannot make an externally controlled/network player gapless, beat-synchronised, or sample accurate.
- Formant/pitch controls are not permission to manipulate or truncate protected singer phrases.

### Recommended integration strategy

Keep Signalsmith Stretch as an evaluated **local-audio** processing candidate only: obtain explicit approval, pin a commit, retain MIT notices, and wrap it in a narrow native adapter. The Playback Orchestrator should schedule a precomputed stretch plan before the callback; the callback receives only ready state/buffers. Enable it only after measured macOS ARM64 and Windows x64 tests show acceptable latency/artifacts for bounded tempo/pitch changes. The transition planner, not Stretch, remains the authority for beat/key/phrase compatibility and karaoke protection.

### Classification

**Direct dependency / Authorized code reuse.** MIT makes a pinned native FFI dependency or an approved upstream-source reuse licence-compatible, provided the notice is retained and `docs/LICENSES.md` is updated before shipping. It is not added to KUMA by this research ticket.

## Essentia

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/MTG/essentia>.
- Reviewed release/tag: [Essentia 2.1 beta5 (`v2.1_beta5`, commit `ed59cc4`)](https://github.com/MTG/essentia/releases/tag/v2.1_beta5), identified by the upstream releases page as a pre-release; reviewed 2026-12-05. The current development branch is [`master`](https://github.com/MTG/essentia/tree/master), which the upstream README calls latest updates rather than a stable API pin.
- Licence was verified from upstream [`COPYING.txt`](https://github.com/MTG/essentia/blob/master/COPYING.txt), not inferred from a package registry.

### Relevant features/files

| Upstream source | KUMA-relevant finding |
| --- | --- |
| [`src/algorithms/rhythm`](https://github.com/MTG/essentia/tree/master/src/algorithms/rhythm) | Beat/rhythm analysis family, including beat trackers and onset-oriented algorithms useful as an offline cue-point research reference. |
| [`src/algorithms/tonal`](https://github.com/MTG/essentia/tree/master/src/algorithms/tonal) | Key, chroma/HPCP and chord-related analysis building blocks for researching harmonic-compatibility decisions. |
| [`src/algorithms/extractor`](https://github.com/MTG/essentia/tree/master/src/algorithms/extractor) and [`MusicExtractor`](https://essentia.upf.edu/reference/std_MusicExtractor.html) | Composite offline music descriptors, including rhythm/tonal outputs; appropriate for library-preparation research, not an audio-callback dependency. |
| [2.1 beta5 release notes](https://github.com/MTG/essentia/releases/tag/v2.1_beta5) | Records beat-tracker, key/key-extractor, chord-on-beat and pitch/melody algorithm changes, demonstrating the breadth of relevant analysis rather than an integration recommendation. |

### Reusable libs/modules/algorithms

- Study its beat/tempo, onset, key/HPCP/chord, and predominant-melody approaches as **offline algorithm references** for local-media transition metadata. Do not copy code, headers, bindings, models, binaries, or build scripts.
- DJ BeatMix would need a KUMA-owned analysis cache: beat grid/tempo confidence, downbeats/bars or phrase candidates, key/chord confidence, and explicit fallback when confidence is low. Essentia can inform which descriptors to prototype, but it does not prove phrase boundaries or musical compatibility; KUMA must validate them and never force a mix from uncertain metadata.
- MIDI Medley should prefer exact MIDI tempo map, bars, notes and lyric events. For rendered/local-audio material, melody/onset research can suggest instrumental-safe cue candidates, but reference melody and lyric timing remain authoritative for protected vocal decisions.
- A microphone voice-activity feature, if later selected, must be separately validated against live microphones/noise and run off the callback. It may only *assist* the amendment's lyric/reference-melody rules; it may never automatically cut an uncertain active vocal phrase or Contest Mode scoring window.

### License

The actual upstream [`COPYING.txt`](https://github.com/MTG/essentia/blob/master/COPYING.txt) is **GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)**. The repository also labels the project AGPL-3.0. Under KUMA's guardrail forbidding GPL/AGPL copied or linked code absent `docs/LICENSES.md` and explicit user approval, KUMA must not link, embed, vendor, or distribute Essentia or its bindings. This ticket treats it as a research source only; this is not legal advice.

### Maintenance status

Essentia has an active public issue/PR tracker and an upstream `master` branch. Its latest upstream GitHub release shown in the reviewed releases page is the explicitly preliminary 2.1 beta5 rather than a current stable release. Treat algorithms, descriptor names and APIs as version-sensitive; pin a source/release and reproduce an evaluation dataset if a future approved spike is requested.

### macOS ARM64 + Windows x64 compatibility

The upstream release notes document MSVC build flags and MinGW-w64 work, and the source is portable C++ with optional build features. That is limited source evidence for Windows x64 builds, not shipped-binary or macOS ARM64 proof. KUMA does not adopt it, so no platform packaging claim is made; any future, explicitly approved isolated evaluation must build/test separately on both targets.

### Runtime deps

Direct use would bring a C++ library plus optional/selected FFT, audio decoding, Python-binding, extractor and machine-learning/model dependencies. The upstream 2.1 beta5 notes say dependencies can be optional and algorithms may be included/ignored selectively, but that does not reduce the AGPL consequence. None are KUMA runtime dependencies under this ticket.

### Latency/perf notes

Essentia's descriptors are suitable for preparation/batch analysis of already-local media, where KUMA can cache versioned results and inspect confidence. They are not a licence-safe real-time component and no upstream statement is KUMA callback-safety proof. Do not decode files, allocate, block, log, run extractors, or load models in the audio callback; never make a transition decision solely from late/low-confidence analysis.

### Integration complexity

**Prohibitive for KUMA direct integration.** Besides a large C++/optional-dependency surface and platform packaging, AGPL terms conflict with the project's no GPL/AGPL linked/copied-code guardrail. Treating outputs from an external analysis service would also add privacy, latency and offline-resilience concerns and is not authorized by this ticket.

### Known limitations

- No licence-safe direct dependency path has been approved for KUMA.
- Beat/key/chord/melody estimates have confidence/error cases; they do not equal phrase semantics, singer intent, lyric completion, or harmonic suitability.
- Audio analysis cannot replace MIDI/lyric timing when that deterministic information exists.
- Microphone activity under accompaniment, room noise and bleed must not be treated as reliable singer VAD without a separate live-data validation and user policy.

### Recommended integration strategy

Do not integrate Essentia. Use its documentation, algorithms and published descriptor vocabulary to design independent, permissively licensed or KUMA-owned offline-analysis experiments later. Store only local derived transition metadata after a validated implementation; do not upload microphone recordings or local media. Require confidence thresholds, manual/automatic fallback to Gapless or protected end-of-song behaviour, and lyric/reference-melody/Contest Mode constraints ahead of all automatic mix suggestions.

### Classification

**Algorithm reference only — never a Direct dependency.** AGPL-3.0-or-later is confirmed from the upstream licence file, so this classification is mandatory under KUMA's guardrails.

## aubio

### Upstream URL + commit/tag + date

- Upstream: <https://github.com/aubio/aubio>.
- Reviewed stable API documentation: [aubio 0.4.9](https://aubio.org/doc/latest/); reviewed source branch: [`master`](https://github.com/aubio/aubio/tree/master), 2026-12-05. The upstream documentation identifies 0.4.9 as its current documented API; `master` is not a release pin and must not be consumed directly.
- Licence was verified from upstream [`COPYING`](https://github.com/aubio/aubio/blob/master/COPYING), not inferred from GitHub topics or downstream packages.

### Relevant features/files

| Upstream source | KUMA-relevant finding |
| --- | --- |
| [`src/onset`](https://github.com/aubio/aubio/tree/master/src/onset) and [onset API](https://aubio.org/doc/latest/onset_8h.html) | Onset/attack-time detection candidates for researching local-audio cue points. |
| [`src/tempo`](https://github.com/aubio/aubio/tree/master/src/tempo) and [tempo API](https://aubio.org/doc/latest/tempo_8h.html) | Beat-location/tempo-tracking building blocks, relevant to a BeatMix metadata experiment. |
| [`src/pitch`](https://github.com/aubio/aubio/tree/master/src/pitch) and [pitch API](https://aubio.org/doc/latest/pitch_8h.html) | Fundamental-frequency estimation methods, useful as a reference for melody/pitch-contour experiments. |
| [upstream documentation](https://aubio.org/doc/latest/) | The project documents pitch, onset/attack and beat annotations, and the `aubioquiet` tool as silence/noise-region detection. |

### Reusable libs/modules/algorithms

- aubio's onset, tempo/beat and pitch-estimation families are concise **algorithm references** for a future KUMA-owned/permissively licensed analysis path. Do not copy or link aubio source/API code.
- For DJ BeatMix, an independent implementation can be evaluated against aubio-like beat/onset outputs to produce candidate beat grids and intro/outro cues. aubio does not provide key/chord/harmonic-compatibility analysis, bar/phrase semantics, or a policy for poor confidence; it cannot by itself meet §6.
- For MIDI Medley, exact MIDI tempo, bars, note state, lyrics and reference melody remain the source of truth. Audio onset/pitch research may assist only when MIDI metadata is missing or when analysing local rendered audio.
- `aubioquiet`/silence thresholding is **not speech VAD**. It can distinguish low/high signal energy, not reliably determine whether a singer is actively voicing over accompaniment/noise. Do not use it as the optional microphone VAD required by §8; a separately evaluated VAD could provide a conservative assist signal off the callback.

### License

The actual upstream [`COPYING`](https://github.com/aubio/aubio/blob/master/COPYING) is **GNU General Public License v3.0 or later (GPL-3.0-or-later)**. That is GPL-family, as anticipated in `docs/PLAN.md`. KUMA's guardrails prohibit copied or linked GPL code without `docs/LICENSES.md` and explicit user approval, neither of which this ticket obtains. aubio is therefore reference-only and this summary is not legal advice.

### Maintenance status

aubio has public source, issue and pull-request activity, while its official documentation is explicitly for version 0.4.9. This is evidence that source and docs remain available, not evidence of frequent releases, support commitments, ABI stability, security maintenance or suitability for a production karaoke engine. Re-check the exact tag/commit and licence before any approved evaluation.

### macOS ARM64 + Windows x64 compatibility

aubio is portable C with build files and documented C/Python interfaces, so source builds are plausible on macOS and Windows. No reviewed upstream source establishes a KUMA-ready macOS ARM64 artifact or Windows x64 package, and KUMA intentionally will not package it due to GPL. Any reference benchmark must be isolated and must not be represented as product support.

### Runtime deps

Direct use would require compiling/packaging the C library (and, depending on selected paths, audio I/O/file-decoding and Python tooling). Those are not KUMA dependencies. The standalone command-line tools named in official docs are useful for inspection only and must never be called from KUMA's audio callback.

### Latency/perf notes

The documented API separates allocation (`new_...`) and processing (`..._do`); that is a useful conceptual reminder, not a KUMA real-time guarantee. Onset/tempo/pitch analysis needs windowing/look-ahead and can mis-detect attacks or pitch in polyphonic/vocal-plus-accompaniment material. Run any future equivalent analysis during preload/worker preparation, cache results with algorithm/version/configuration, and use measured deadline/fallback behaviour. Never allocate, lock, I/O, log, or run source decoding in KUMA's callback.

### Integration complexity

**High and unacceptable for direct use.** Even a small C API needs FFI, cross-platform packaging, analysis-window ownership, confidence/fallback design and real-device validation; GPL-3.0-or-later makes direct linking/copying contrary to project policy. Reimplementing a generic idea still needs an independent design and test corpus, not a source translation.

### Known limitations

- No key/chord/harmonic compatibility or phrase/lyric model; it cannot independently schedule DJ BeatMix.
- Silence/noise detection is not reliable microphone speech/voice activity detection in a karaoke mix.
- Beat/onset/pitch estimates do not justify cutting a final note, lyric or Contest Mode performance.
- Source-level portability and algorithm APIs are not measured KUMA latency, accuracy, transition-continuity or accessibility proof.

### Recommended integration strategy

Do not integrate aubio. Retain it only as a reference for evaluating independently implemented/local offline beat, onset and pitch features. Build transition selection around deterministic MIDI/lyrics/reference melody first; when local-audio analysis is later warranted, cache confidence-bearing metadata during Deck B preparation and fall back to a safe non-cutting transition when uncertain. Treat microphone VAD as a separately scoped, privacy-preserving, conservative feature—not an aubio silence threshold.

### Classification

**Algorithm reference only — never a Direct dependency.** The upstream GPL-3.0-or-later `COPYING` file and KUMA's GPL/AGPL guardrail rule out linking, vendoring, or code reuse in this ticket.

## R07 decision summary

| Project | Verified upstream licence | KUMA transition role | Classification |
| --- | --- | --- | --- |
| Signalsmith Stretch | [MIT](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/LICENSE.txt) | Precomputed local-audio pitch/tempo adjustment after KUMA independently selects safe beat/key/phrase-compatible points. | Direct dependency / Authorized code reuse (after approval/pin). |
| Essentia | [AGPL-3.0-or-later](https://github.com/MTG/essentia/blob/master/COPYING.txt) | Research reference for offline beat/key/onset/melody descriptor design and confidence/fallback policies. | Algorithm reference only. |
| aubio | [GPL-3.0-or-later](https://github.com/aubio/aubio/blob/master/COPYING) | Research reference for local beat/onset/pitch candidates; its silence detector is not a microphone VAD. | Algorithm reference only. |

For §6 DJ BeatMix, KUMA must own/pin versioned beat-tempo, phrase-candidate and harmonic-compatibility metadata and refuse automatic mixing at low confidence. For §8 MIDI Medley and karaoke protection, exact MIDI tempo/maps/events, lyric timing and reference melody take precedence; optional live microphone VAD is conservative assistance only. None of these libraries can override the rule that transition/bridge audio is excluded from automatic scoring and no active vocal phrase/final sustain is cut.
