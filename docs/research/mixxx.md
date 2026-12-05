# R04 — Mixxx deep dive

Research date: 2026-12-05. This is a source/document review only: Mixxx was
not cloned, built, run, linked, or copied into KUMA. “Reuse” below means an
independent design informed by publicly observable architecture and behaviour,
never a port, translation, or code-derived implementation.

## Upstream URL + commit/tag + date

- Upstream: <https://github.com/mixxxdj/mixxx>.
- Stable reference: [Mixxx 2.5.6, commit `3ebac44`](https://github.com/mixxxdj/mixxx/releases/tag/2.5.6), released 2026-03-27. The tag is the pinned release identity for this note.
- Source observations were frozen at the upstream `main` commit [`cad6179f05405e9b6dc88fa29fd95c0e6734f365`](https://github.com/mixxxdj/mixxx/tree/cad6179f05405e9b6dc88fa29fd95c0e6734f365) on 2026-12-05. Any future implementation comparison must use a newly reviewed pin; this snapshot is not an implementation dependency or a stable API.

## Relevant features/files

| Upstream source/document | Relevant finding for KUMA |
| --- | --- |
| [`src/engine/enginedeck.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/enginedeck.cpp), [`enginebuffer.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/enginebuffer.cpp#L52-L318), [Engine guide](https://github.com/mixxxdj/mixxx/wiki/Developer-Guide-Engine) | A deck is an `EngineChannel` assembled from ordered `EngineObject`s. `EngineBuffer` owns player-level concerns—read-ahead, rate/key scaling, cue/loop processing, BPM/beat position and sync—then the deck chain applies gain, EQ/effects, clipping and metering before the master mix. Decks and samplers use the same channel model. |
| [`src/engine/enginemixer.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/enginemixer.cpp), [`channelmixer.h`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/channelmixer.h), [legacy EngineMaster guide](https://github.com/mixxxdj/mixxx/wiki/Developer-Guide-Engine/a938162e0ba01c05245a686c7c7a6242d6828047) | The requested legacy `EngineMaster` role is implemented in the reviewed current source as `EngineMixer`. Its `process()` pass processes active deck/sampler/mic channels, routes PFL/main buses, applies crossfader gains and post-fader effects, then main/head/booth processing. This is a useful separation of independently prepared sources from one shared master mixer. |
| [`cachingreader/`](https://github.com/mixxxdj/mixxx/tree/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/cachingreader), [`cachingreader.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/cachingreader/cachingreader.cpp#L13-L87), [`readaheadmanager.h`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/readaheadmanager.h), [Engine Player guide](https://github.com/mixxxdj/mixxx/wiki/Developer-Guide-Engine-Player) | `CachingReader` serves decoded fixed-size chunks from an LRU cache; this snapshot configures 80 × 8192-frame chunks per reader (about 5 MiB stereo). `ReadAheadManager` turns cached raw frames into contiguous reads across direction changes, loops and quantized cues; scalers consume those frames at the requested rate/pitch. Hints identify current position, cue, loop and intro targets to prefetch. |
| [`engineworkerscheduler.h`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/engineworkerscheduler.h), [`cachingreaderworker.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/cachingreader/cachingreaderworker.cpp#L105-L148), [`enginebuffer.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/enginebuffer.cpp) | Track loading/failure paths are explicitly marked as running in the `EngineWorker` pool. The reader worker opens/closes/decodes `SoundSource` data and returns updates through its FIFO, while `EngineBuffer` binds its reader to the scheduler rather than doing preparation on the engine callback. |
| [`sync/enginesync.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/sync/enginesync.cpp#L28-L118), [`synccontrol.h`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/sync/synccontrol.h), [`controls/bpmcontrol.h`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/controls/bpmcontrol.h) | `EngineSync` coordinates an internal clock and per-deck `SyncControl` participants. `BpmControl` holds BPM, beat distance and phase/rate adjustment methods. Sync processing has callback-start/end boundaries, and a follower can receive a requested phase correction after a seek. |
| [`library/autodj/autodjprocessor.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/library/autodj/autodjprocessor.cpp#L1262-L1352), [`dlgautodj.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/library/autodj/dlgautodj.cpp) | AutoDJ selects opposite-side decks, calculates per-deck start/fade points from intro/outro metadata and waits while loading. The UI exposes modes including Full Intro + Outro, Fade At Outro Start, Full Track, Skip Silence and Skip Silence Start Full Volume, plus a manual “Fade now” trigger and configurable duration. |
| [`enginexfader.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/enginexfader.cpp#L9-L77), [`enginemixer.cpp`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/src/engine/enginemixer.cpp), [manual: crossfader](https://github.com/mixxxdj/mixxx/wiki/Manual) | The mixer obtains left/right gains from `EngineXfader::getXfadeGains()` using crossfader position, user curve, calibration, mode and reversal. The constant-power option preserves `gain_left² + gain_right² = 1`; the user manual confirms the curve is a preference, not simply a raw volume slider. |
| [Engine callback-thread guidance](https://github.com/mixxxdj/mixxx/wiki/Developer-Guide-Engine), [performance notes](https://github.com/mixxxdj/mixxx/wiki/performance%20improvements) | The OS audio callback reaches `SoundManager`, then the mixer. Mixxx documents I/O and mutex blocking there as dangerous; its performance notes require any unavoidable callback mutex use to be non-blocking (`tryLock`). This is both a useful pattern and a warning not to overstate its hard-real-time guarantee. |

### Deck and master-mixing model

The important architectural observation is not the individual C++ classes but
the direction of data ownership: each active source produces a fixed callback
buffer through a local chain, while the master alone decides source gain,
crossfader-side routing and main/headphone/booth buses. The master invokes
`EngineSync::onCallbackStart()`, processes active channels, obtains the
crossfader gains and post-processes the resulting buses. `EngineBuffer` has a
preallocated crossfade buffer and queues user-originated seek/sync requests so
that state changes are applied at an engine boundary rather than requiring an
audio callback to wait for the UI or loader.

### Caching, reader and buffering model

The [Engine Player guide](https://github.com/mixxxdj/mixxx/wiki/Developer-Guide-Engine-Player)
documents two distinct jobs. In the callback path, `CachingReader::read()`
only consults decoded cache chunks; a cache miss is reported as unavailable
instead of performing file I/O. Hints then wake a background reader worker to
decode `SoundSource` data and return chunks through a wait-free FIFO. The LRU
is bounded: a least-recently-used decoded chunk is recycled when capacity is
full. `ReadAheadManager` provides the scaler with the next contiguous raw
samples, including loop/cue boundary handling; the scaler can request another
segment to fill the remainder. This trades a cache miss for temporary missing
audio/silence rather than blocking the output deadline.

### Sync Lock and beat-grid sync

Mixxx uses a shared sync coordinator plus a per-deck participant, not a direct
deck-to-deck call. `EngineSync` selects/updates a leader and propagates BPM
events; `BpmControl` describes a track in terms of local/effective BPM, beat
distance and phase. During a callback, followers calculate rate correction;
when a seek changes the leader's grid position, followers are asked to re-phase
at the next callback boundary. The accompanying [Sync Lock wiki page](https://github.com/mixxxdj/mixxx/wiki/Developer-Guide-SyncLock)
is explicitly marked AI-generated and under manual review, so this note treats
it only as navigation and relies on the linked `EngineSync`/`BpmControl` source
topology for the claims above. Beat-grid quality remains a prerequisite: bad or
missing grids cannot turn a tempo adjustment into musically correct alignment.

### AutoDJ scheduling and crossfader curves

AutoDJ is a scheduling policy layered above the mixer, not a replacement for
the mixer. Its transition calculator selects when outgoing/incoming deck
segments overlap from user metadata (intro/outro/cue and silence modes) and
then drives the normal two-deck crossfader. “Full Intro + Outro” preserves both
marked segments when possible; “Fade At Outro Start” begins at the outgoing
outro and may truncate an excess outro; fixed/full-track and silence-skipping
modes make different timing trade-offs. The source/UI itself warns that AutoDJ
requires two stopped/playing decks assigned to opposite crossfader sides.

For the overlap itself, the x-fader is parameterised rather than assumed to be
equal-power. Mixxx takes left/right gains from position plus curve,
calibration, mode and reverse settings, then applies them to the channel mix.
KUMA should treat equal-power and linear fades as explicitly tested options
with a headroom/limiter policy, not copy Mixxx's curve equations or user
semantics.

### Callback versus worker work

| Where | Work observed in Mixxx | KUMA-safe lesson |
| --- | --- | --- |
| OS callback / engine pass | Process already-active channels; use current controls, cached frames and preallocated buffers; calculate sync/ramp/crossfader gains; mix and post-process output buses. | Keep this bounded and allocation-free; it must only read immutable/prepared state and write the output buffer. |
| Reader/engine worker | Load/eject preparation paths, file reads, media decode, cache fill, cache-miss recovery and track-load notification. | Perform MIDI parsing, SoundFont creation, local-audio decode/resample, loudness analysis, lyric/reference-melody parsing and transition-plan creation before a deck becomes Ready. |
| UI/library/background services | User requests, AutoDJ policy calculation, library/database work and controls that request a future state change. | Validate and compile commands off-thread, then hand over a small immutable `PreparedDeck`/transition plan through a bounded lock-free channel. |

Mixxx's own performance notes identify callback locking as a continuing risk
area, even where it uses non-blocking attempts. KUMA's amendment is stricter:
the audio callback must allocate, lock, perform I/O and log **nothing**. Thus
it may adopt the *separation* of Mixxx's design but not relax KUMA's rule to
match a `tryLock` fallback.

## Reusable libs/modules/algorithms

- **No Mixxx library or source module is selected for reuse.** It is a complete
  GPL application with C++/Qt ownership, not a Rust crate or permissively
  licensed engine component.
- **Architecture reference:** independently implement the source/deck/master
  split; callback-time state snapshots; bounded deck lifecycle; and a
  preparation-to-callback hand-off. These are general engineering patterns,
  not copied class designs or APIs.
- **Algorithm reference:** separately derive and test a beat/phrase alignment
  model from KUMA's MIDI tempo map, lyric timing and local-audio analysis; use
  independently chosen gain curves and deterministic offline renders. Do not
  reproduce `EngineXfader`, `AutoDJProcessor`, `EngineSync`, cache layout or
  curve formulas from source.
- **Negative selection:** do not take Mixxx's build system, Qt controls,
  SoundSource/plugin stack, skins, controller mappings, worker scheduler or
  audio engine as a dependency. KUMA's planned Rust/CPAL/symphonia/rubato/
  rustysynth stack remains the integration boundary.

## License

The upstream [`LICENSE`](https://github.com/mixxxdj/mixxx/blob/cad6179f05405e9b6dc88fa29fd95c0e6734f365/LICENSE#L1-L9)
states that Mixxx is free software under the **GNU General Public License,
version 2 or (at the recipient's option) any later version**; it then includes
third-party licence texts for distributed components. This is verified from the
upstream licence file, not from a repository badge. GPLv2-or-later is
incompatible with copying, translating, linking or distributing Mixxx-derived
engine code inside KUMA's intended non-GPL product without separate upstream
permission and legal review. The licence file also means bundled components
need their own file-level review; it is not a blanket permissive grant.

## Maintenance status

Mixxx is actively maintained as of the research date: its signed
[2.5.6 release](https://github.com/mixxxdj/mixxx/releases/tag/2.5.6) identifies
it as the last 2.5 minor release, the repository's `main` branch contains a
2.7-alpha line, and its [milestones](https://github.com/mixxxdj/mixxx/milestones?state=closed)
show a completed 2.5.6 milestone. The project documents current build scripts,
tests and a maintained source tree. This is maintenance evidence only—not an
API/ABI promise, a security certification, or permission to track a moving
branch in KUMA.

## macOS ARM64 + Windows x64 compatibility

- **macOS ARM64:** Mixxx maintains a dedicated
  [macOS arm64 dependency-build guide](https://github.com/mixxxdj/mixxx/wiki/Compiling-dependencies-for-macOS-arm64)
  using an `arm64-osx` vcpkg triplet. That is credible source-build evidence,
  but it does not prove KUMA's Rust audio stack, device permissions, buffer
  stability or transition timing on a particular Apple-Silicon machine.
- **Windows x64:** the maintained
  [contribution/build guidance](https://github.com/mixxxdj/mixxx/blob/main/CONTRIBUTING.md)
  supplies a Windows build environment, while releases distribute Windows
  builds. This is product/build evidence, not a component ABI for KUMA.
- KUMA must compile and measure its own engine in the prescribed `macos-14`
  and `windows-latest` matrix, then run real-device transition measurements on
  macOS ARM64 and Windows x64. It must not embed or launch Mixxx to claim this
  compatibility.

## Runtime deps

Mixxx is a substantial C++/Qt application with an OS audio interface,
database/library, media decoding, controller, effect and optional feature
dependencies. Its [contribution guide](https://github.com/mixxxdj/mixxx/blob/main/CONTRIBUTING.md)
requires platform-specific build environments (documented download footprints
are roughly 1.5 GB for macOS and 2.5 GB for Windows) and points to the
Mixxx-managed vcpkg dependency tree for macOS/Windows. These are dependencies
of the application, **not** dependencies KUMA should introduce. In particular,
adding Qt, Mixxx's cache/decoder stack or its audio backend would duplicate the
planned CPAL/Tauri/Rust ownership boundary and add GPL exposure.

## Latency/performance notes

- Audio deadlines are buffer-size and sample-rate dependent. The Mixxx engine
  is called repeatedly by the OS audio callback, so a slow decode, lock, heap
  allocation, log sink or database query can produce an xrun/underrun.
- Mixxx mitigates media I/O through predecoded cache chunks, read-ahead hints,
  bounded LRU eviction, a worker-side decoder and a wait-free return FIFO. It
  also preallocates at least some callback buffers, such as `EngineBuffer`'s
  crossfade buffer. These are architectural mitigation techniques, not portable
  latency measurements.
- The source explicitly disables some expensive key-lock/scaler cases at
  extreme speeds because they can force large allocations and underruns. KUMA
  should similarly decide capability/quality before a transition—not discover
  it inside the audio callback.
- No reviewed Mixxx source establishes KUMA's target zero-gap transitions,
  latency, CPU, headroom, underrun rate or RSS behaviour. KUMA must render 100
  deterministic offline MIDI↔MIDI/MIDI↔audio transitions, then measure real
  hardware separately as required by the architecture amendment.

## Integration complexity

**High and inappropriate as a direct integration; medium as a design
reference.** Mixxx combines C++, Qt, native drivers, media/plugin/decoder
ownership, user-control state, a large engine and GPL licensing. Embedding or
porting any central engine element would be a significant language/runtime and
licence migration with real-time risk. Independently building KUMA's smaller
two-deck core—a prepared source adapter per deck, lock-free command hand-off,
fixed-size mixer buffers, deterministic transition planner and offline
renderer—is tractable but needs its own tests and device metrics.

## Known limitations

- Beat-grid/AutoDJ metadata can be absent or wrong. BPM/phase alignment does
  not identify a lyric, a final sustained vocal note, a singer hand-off or an
  appropriate karaoke phrase boundary.
- AutoDJ's DJ-centric policy may deliberately trim outro material. That is
  unsafe as a KUMA default because amendment section 8 prohibits cutting an
  active vocal phrase, required lyric, final sustained note, unfinished
  performance or Contest Mode performance.
- A cache miss can avoid blocking but cannot guarantee audible continuity;
  preparation readiness and failure policy are still required. A network or
  externally controlled source has still weaker scheduling guarantees.
- Crossfader curves change perceived loudness and can create peak/headroom
  problems during overlap. KUMA needs per-deck gain, normalization where
  available, master limiter and click-free ramps.
- Mixxx documents performance hazards rather than proving a universal strict
  real-time guarantee. KUMA must retain its stronger “no allocation, lock,
  I/O or logging” callback invariant and test it with `assert_no_alloc`.
- This research does not authorize any Mixxx code reuse; it does not assess
  every third-party component listed inside Mixxx's large licence file.

## Recommended integration strategy

Use Mixxx solely as an **architecture/algorithm reference**. Implement KUMA's
own `Deck A`, `Deck B` and master mixer in Rust with preallocated fixed-size
buffers and source capabilities. A preparation worker should decode/resample
local audio or parse/allocate MIDI/SoundFont resources, calculate loudness and
compile a transition plan before the deck becomes `Ready`; a bounded lock-free
handoff makes it visible to the callback. The callback should only consume
prepared frames/events, apply sample-accurate gain ramps and mix/limit.

Create a KUMA-owned phrase guard before every automatic transition: derive a
safe outgoing boundary from MIDI lyric/note timing and sustain/controller
state, and use optional microphone VAD only as an additional veto. For local
audio without structured lyrics, use conservative end/intro metadata and an
explicit manual override; never infer “safe” from beat grid alone. Make
beat/phrase alignment, bridge selection, fade curve, peak limit and fallback
state pure/offline-testable functions. Keep transition/bridge audio outside
Contest Mode scoring and finalise the score window before the next singer.

## Classification

**Architecture reference and Algorithm reference.** The primary classification
is **Architecture reference**; beat-grid/transition-planning ideas are also an
**Algorithm reference**. Mixxx is GPLv2-or-later, so it is neither a Direct
dependency nor Authorized code reuse candidate for KUMA absent separate written
permission and licence review.

## Mapping to KUMA transitions

The following maps Mixxx mechanisms to KUMA behaviour by independent design;
none authorizes code copying. In every automatic path, the KUMA phrase guard is
a hard gate: `vocal_active`, an unfinished lyric syllable, a MIDI note held by
sustain, a required final note, an unfinished performance, or Contest Mode
finalization means **defer/cancel the overlap**, even when a beat-grid or
silence calculation says “transition now.”

| Mixxx mechanism | MIDI → MIDI transition | MIDI → local-audio transition | Concrete KUMA rule |
| --- | --- | --- | --- |
| **Two independent decks plus one master mixer** (`EngineDeck`/`EngineBuffer` → `EngineMixer`) | Keep A rendering the current MIDI and pre-prepare B's parsed MIDI, SoundFont allocation, tempo map, lyric/reference-melody timeline and initial controller/program state. At an approved phrase boundary, mix both deck buffers with scheduled ramps; only after A reaches a musical cleanup point send all-notes-off, sustain-off and controller reset for A. | Keep A's MIDI synth alive while B is already decoding/resampling local audio, measuring loudness and filling its prepared buffer. Start B only at the phrase-safe frame; mix it through the same master gain/limiter path. | Deck preparation failure cannot mutate active A. The master owns per-deck gain, headroom and limiter, so a source-type switch is not a separate ad-hoc playback path. |
| **Reader/cache/read-ahead hints and worker-side decode** (`CachingReader`, `ReadAheadManager`) | Translate this to a bounded worker preload: parse MIDI, resolve tempo/lyric events, allocate/render-ahead synth buffers and cache possible bar/phrase entry frames before asking for a transition. | Decode/resample B and maintain a bounded frame ring ahead of the planned entry; if B lacks its readiness margin, keep A playing or use an authorised instrumental bridge—not callback I/O and not silence. | The callback only pops prepared frames/events from lock-free bounded queues. Never load a SoundFont, parse a MIDI, open a file, decode/resample, allocate, lock or log there. |
| **Sync Lock plus BPM/beat-distance phase coordination** (`EngineSync`, `SyncControl`, `BpmControl`) | Use KUMA's own tempo-map/bar math to select a B entry on a compatible bar/phrase and, only when musically acceptable, align drum/bass continuity. MIDI beat alignment is subordinate to lyric/note/sustain protection; it never retimes an active vocal phrase. | If the local-audio adapter has reliable beat/tempo metadata and capability says `beatSync: true`, align B's instrumental intro to a safe A phrase-end; otherwise use a time-based equal-power/gapless transition and report that beat sync is unavailable. | A `TransitionPlan` records confidence/capabilities and exact frame targets. Low-confidence grids disable BeatMix rather than guessing; no YouTube-style capability may be claimed for local audio without measurement. |
| **AutoDJ timing modes and manual Fade Now** (`AutoDJProcessor`) | Reinterpret intro/outro markers as *candidate windows*, then intersect them with the MIDI lyric timeline, note-off/sustain state, singer policy and Contest Mode state. A full outro can overlap only after the last protected vocal event; otherwise wait for completion or choose an instrumental-only bridge. | Use local-audio intro/outro/silence analysis only to prepare B and suggest a window. It cannot authorize cutting A's vocal; a manual trigger queues the next approved safe frame rather than forcing an immediate fade. | Model `WaitingForPhraseEnd`, `Bridge`, `Fading`, `Completed` and `Failed` explicitly. A policy decision is made off-thread; callback execution is merely the already-approved ramp. |
| **Parameterised crossfader gain law** (`EngineXfader`) | Apply a KUMA-owned, tested linear or equal-power ramp to two rendered deck buffers, preserving master headroom and limiting peaks. | Apply the same source-neutral ramp after loudness normalization/trim where available; do not use incompatible per-source volume logic. | Test summed power, peak ceiling and maximum adjacent-sample step offline. Crossfade duration is capped by the safe phrase window; if there is no safe overlap, use gapless after the phrase/end or a bridge, never a vocal cut. |

This mapping satisfies the Dual Deck model in amendment sections 5–9 while
keeping Mixxx as reference material only. It deliberately makes lyric/note and
Contest Mode protection a higher-priority scheduler input than DJ-style beat
matching, silence trimming or crossfader timing.
