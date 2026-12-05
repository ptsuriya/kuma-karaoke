# Reference Repository Research and Code Reuse — Brief

Before implementing custom engines, inspect the following reference
projects.

## Existing KUMA Project
- https://github.com/ptsuriya/watch_together
- https://github.com/ptsuriya/watch_together/tree/main/extension

## Karaoke Systems
- https://github.com/ThePost10913/syskaraoke-free
- https://mugen.karaokes.moe/
- https://github.com/UltraStar-Deluxe/USDX
- https://github.com/performous/performous

## DJ and Seamless Playback
- https://github.com/mixxxdj/mixxx

## MIDI, SoundFont and Audio Engine
- https://github.com/FluidSynth/fluidsynth
- https://github.com/spessasus/SpessaSynth
- https://github.com/juce-framework/JUCE
- https://github.com/Signalsmith-Audio/signalsmith-stretch
- https://github.com/MTG/essentia

## AI Audio and Singing Analysis
- https://github.com/spotify/basic-pitch
- https://github.com/tsurumeso/vocal-remover
- https://github.com/facebookresearch/demucs
- https://github.com/aubio/aubio
- https://github.com/marl/crepe

## Research Instructions

For each project, identify:
1. Relevant features and implementation files.
2. Reusable libraries, modules, and algorithms.
3. License restrictions (verified from the upstream LICENSE file).
4. Maintenance status.
5. macOS ARM64 and Windows x64 compatibility.
6. Runtime dependencies.
7. Audio latency and performance considerations.
8. Integration complexity.
9. Known limitations.
10. Recommended integration strategy.

Classify each project as one of: Direct dependency / Authorized code reuse /
Algorithm reference / Architecture reference / UI/UX reference only / Not
recommended.

Treat SysKaraoke as a functional reference only — do not reverse-engineer or
reuse proprietary components without authorization. Respect YouTube
platform policies and third-party licenses. Do not modify the existing
`watch_together` repository or its production services. Prioritize
maintained, proven audio components over writing new DSP algorithms from
scratch. Pay particular attention to Mixxx's Dual Deck architecture,
transition scheduling, beat synchronization, audio buffering, and real-time
mixing, and how these approaches can support seamless MIDI-to-MIDI and
MIDI-to-local-audio karaoke transitions without interrupting active vocal
phrases.

Deliverables: `docs/REFERENCE_RESEARCH.md` and `docs/LICENSES.md`. After
research, select the simplest reliable integration strategy and continue
implementation — do not stop at research or planning.

See [docs/PLAN.md](./PLAN.md) for the worker-ticket breakdown (Track R)
that executes this brief.
