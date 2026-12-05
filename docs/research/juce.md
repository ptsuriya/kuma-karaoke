# R06 — JUCE framework

Research date: 2026-12-05. This is a documentation/source review only. JUCE
was not cloned, built, linked, or copied into KUMA.

## Upstream URL + commit/tag + date

- Upstream: <https://github.com/juce-framework/JUCE>.
- Stable reference: [JUCE 9.0.6, commit `654bdbc`](https://github.com/juce-framework/JUCE/releases/tag/9.0.6), the latest GitHub release observed on 2026-12-05 (released 2026-11-19).
- Licence terms were checked against upstream [`LICENSE.md`](https://github.com/juce-framework/JUCE/blob/master/LICENSE.md) and the publisher's [JUCE 9 EULA](https://juce.com/legal/juce-9-licence/) on 2026-12-05. Licence/pricing terms are deliberately not inferred from older JUCE releases.

## Relevant features/files

| Upstream module/source | What it would provide |
| --- | --- |
| [`modules/juce_audio_basics`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_audio_basics), [`juce_audio_devices`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_audio_devices), [`juce_audio_formats`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_audio_formats), [`juce_dsp`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_dsp) | A cross-platform C++ audio/MIDI foundation: buffers, MIDI messages/files, synthesis utilities, device I/O, recording/playback, format readers/writers, and DSP primitives. The official [module index](https://docs.juce.com/master/index.html) describes these modules and their scopes. |
| [`modules/juce_audio_processors`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_audio_processors) and [`juce_audio_processors_headless`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_audio_processors_headless) | Plugin discovery/loading and audio-processor execution. `AudioPluginFormatManager` exposes synchronous and asynchronous instance creation; its documentation requires non-blocking/asynchronous handling for AUv3 on the message thread. |
| [`modules/juce_audio_plugin_client`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_audio_plugin_client) | Build VST/VST3, AU/AUv3, AAX and LV2 plug-ins. JUCE's [features page](https://juce.com/features/) also states it can host VST, VST3, AU, AUv3 and LV2 plug-ins in an application. |
| [`modules/juce_gui_basics`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_gui_basics), [`juce_graphics`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_graphics), [`juce_gui_extra`](https://github.com/juce-framework/JUCE/tree/9.0.6/modules/juce_gui_extra) | A native C++ GUI/event/rendering layer, including widgets, 2D graphics, font/image support and accessibility integrations. |
| [`extras/AudioPluginHost`](https://github.com/juce-framework/JUCE/tree/9.0.6/extras/AudioPluginHost) | A host application example useful for observing product scope and plugin-host configuration; it is not selected for copying or embedding. |

## Reusable libs/modules/algorithms

- **No JUCE source, headers, binaries, or modules are selected for reuse.** Linking or copying even a small JUCE module would make JUCE a KUMA dependency and invoke its licence choice.
- As an **architecture reference**, JUCE demonstrates a cohesive boundary between device I/O, a buffer/DSP graph, plug-in format management and GUI. KUMA may independently design equivalent boundaries in Rust/Tauri without porting classes, APIs, examples, or DSP implementations.
- If KUMA later has a validated product need for third-party effect/instrument hosting, the relevant capability is `juce_audio_processors` plus the format-specific host switches—not an implication that every JUCE plug-in format is portable or appropriate for KUMA.

## License

JUCE's current upstream [`LICENSE.md`](https://github.com/juce-framework/JUCE/blob/master/LICENSE.md) says that its framework modules are **dual-licensed under AGPLv3 and the commercial JUCE licence**. It further points non-AGPL users to the [JUCE 9 EULA](https://juce.com/legal/juce-9-licence/); the publisher's current [licensing FAQ](https://juce.com/get-juce/#licensing-faq) says closed-source binaries containing JUCE require a JUCE licence unless the AGPLv3 route is used. Bundled third-party material has a separate [SPDX inventory](https://github.com/juce-framework/JUCE/blob/master/JUCE.spdx.json), so JUCE's top-level terms do not remove the need to review enabled third-party components.

The current JUCE 9 EULA lists commercial licence types as **Starter, Indie, Pro, and Educational**. At the research date its table states: Starter has a US$20,000 annual revenue/funding cap and is free/perpetual; Indie has a US$300,000 cap, US$40/user/month (one-month minimum) or US$800 perpetual; Pro has no cap, US$175/user/month (12-month minimum) or US$3,500 perpetual; Educational is free/perpetual subject to its eligibility requirements. The EULA says the limits are based on revenue/funding in the preceding 12 months. These figures and eligibility are publisher terms, not a legal interpretation; they can change and must be rechecked before procurement.

For a distributed closed-source KUMA desktop host that combines JUCE with KUMA code, choosing AGPLv3 is not compatible with keeping that combined host proprietary: AGPLv3's corresponding-source obligations would require the host to be distributed under AGPL-compatible terms. The alternative is a suitable JUCE commercial entitlement under the current EULA (including all seat, revenue and distribution conditions). This is a product/licensing decision requiring user approval and, where needed, legal advice—not a technical workaround.

## Maintenance status

JUCE is actively maintained as of the research date. The upstream releases page identifies [9.0.6](https://github.com/juce-framework/JUCE/releases/tag/9.0.6) as latest and records recent fixes to macOS, Windows, WASAPI, CoreMIDI and plug-in-related behaviour. The repository documents both CMake and Projucer project paths. Active maintenance is not a promise of ABI stability, host compatibility, security certification, or real-time suitability for KUMA.

## macOS ARM64 + Windows x64 compatibility

JUCE's upstream [README](https://github.com/juce-framework/JUCE/blob/9.0.6/README.md) lists macOS Apple Silicon (`arm64`) and Windows x64 build/deployment support, while its product documentation presents a single-codebase framework for native Windows and macOS applications. It exports Xcode and Visual Studio projects through Projucer or integrates through CMake. Its device layer has macOS/CoreAudio and Windows/WASAPI support; the JUCE 9.0.6 notes include fixes in both areas. This is credible framework compatibility evidence for macOS ARM64 and Windows x64 source builds, but it is not KUMA device-test proof. KUMA must still compile its own host and measure actual audio devices, plug-ins, buffer sizes and transition behaviour on both targets.

AU/AUv3 hosting is macOS-specific, while VST3 is the cross-platform option relevant to both target desktops. A plug-in's own architecture, signing/notarisation, SDK terms, CPU architecture and sandboxing may still prevent it from loading; JUCE framework support does not certify arbitrary third-party plug-ins.

## Runtime deps

Direct adoption would introduce a C++ toolchain and JUCE build integration (CMake 3.22+ is required for JUCE's CMake route), native OS audio/window APIs, and the chosen plug-in SDK/wrapper surface. The module list also includes third-party software inventoried in [`JUCE.spdx.json`](https://github.com/juce-framework/JUCE/blob/master/JUCE.spdx.json). Enabling particular host formats may add constraints: JUCE documents VST/VST3/AU/LADSPA/LV2/ARA host configuration, notes that LADSPA's header is external and LGPL, and requires the separately obtained ARA SDK for ARA hosting.

Those are dependencies JUCE would bring to a hypothetical C++ host, not KUMA dependencies today. The planned Rust audio core and Tauri/React interfaces avoid this C++/native-GUI ownership boundary by default.

## Latency/perf notes

- JUCE provides low-level buffers, device callbacks, MIDI and DSP facilities, but it cannot make KUMA's latency or continuity guarantees on its own; these depend on driver, buffer, plug-in and scheduling choices.
- Plug-in scan/instantiation is preparation work, not audio-callback work. The `AudioPluginFormatManager` documentation specifically calls out asynchronous/non-message-thread creation for AUv3. KUMA would likewise need plugin discovery, validation, construction and failure isolation off its real-time callback.
- Third-party plug-ins may allocate, lock, block, crash, exceed CPU budget, add latency, or violate KUMA's callback constraints. A host needs per-plug-in latency accounting, timeout/crash policy and bypass/fallback handling; JUCE does not supply a blanket safety guarantee.
- KUMA's non-negotiable callback rule remains stricter: no allocation, locking, I/O or logging in the audio callback. JUCE is a useful reference for layer separation, but never evidence that KUMA's MIDI-to-MIDI or MIDI-to-audio transitions are seamless.

## Integration complexity

**High.** Using JUCE would mean either replacing/bridging KUMA's planned Rust `cpal`/`symphonia`/`rubato`/`rustysynth` path with a C++ engine, or maintaining a carefully designed FFI boundary. Either approach must integrate the Tauri/React UI with JUCE's native GUI/event model, map device and lifecycle ownership, protect the callback boundary, package per-OS plug-in hosting safely, and resolve the licence before a line is linked. VST/AU support also adds untrusted third-party binary and platform-distribution complexity outside the karaoke MVP.

## Known limitations

- JUCE is a general C++ application/audio framework, not a karaoke engine. It does not provide KUMA's Thai lyric semantics, reference-melody scoring, singer/Contest Mode protection, remote queue reconciliation, phrase-safe scheduling, or a MIDI-to-local-audio transition policy.
- Hosting capability is format- and platform-specific; AU is macOS-only and an individual plug-in can fail discovery/loading or be unsuitable for the target CPU/host.
- A plug-in host cannot guarantee gapless/network-free audio from arbitrary plug-ins. Plug-in latency, state restoration, scanning and UI hosting need their own measurement and containment plan.
- JUCE's GUI would overlap with KUMA's Tauri/React desktop interfaces. Embedding both UI stacks without a clear ownership boundary risks duplicate window/event/accessibility concerns.
- The licence decision is material: AGPLv3 creates source-disclosure obligations for an AGPL distribution, while commercial use must stay within the then-current EULA. This research is not legal advice.

## Recommended integration strategy

Keep JUCE out of KUMA's dependency graph for the MVP and Phase 0. Retain it as a documented reference for separating audio devices, DSP/mixing, plugin management and desktop UI responsibilities. Continue the planned Rust engine: prepare MIDI/audio resources and transition plans on workers; pass only preallocated, ready state to the callback; keep the Tauri/React interfaces as the UI owner.

Do not implement VST/AU hosting merely because JUCE can do so. If a later, approved product requirement needs third-party plug-ins, first define the supported formats/platforms, real-time/plugin failure model, licence/procurement owner, and macOS ARM64 + Windows x64 test matrix. Only then may the user explicitly approve a suitable commercial JUCE licence and a fresh technical/licence review; that would be a new architecture decision, not a retroactive authorization to link JUCE.

## Classification

**Architecture reference (default); not a Direct dependency.** This classification is intentional even though JUCE has broad audio, GUI and VST/AU-hosting capabilities: without an explicit user decision to acquire and comply with a suitable commercial JUCE licence, adopting it would require KUMA to take the AGPLv3 path and distribute the combined desktop host accordingly. A commercial licence later is a necessary decision gate, not an automatic recommendation to add JUCE.
