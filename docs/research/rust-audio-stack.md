# R09 — Rust audio stack and Tauri 2 webview media check

Research date: 2026-12-05. Primary sources only: crates.io API, upstream
GitHub `LICENSE` files, upstream README/source, docs.rs, and Tauri/wry source
plus public issue reports. No crate was cloned, built, linked, or copied into
KUMA. CPU, latency, and device statements are not KUMA measurements. Version
pins below are the current crates.io stable releases on the research date;
licences were confirmed from the upstream licence file, not only the manifest.

This ticket feeds Phase 0 spikes **A01–A07** (Rust audio engine) and **A08**
(Tauri webview/YouTube), and the **Gate G1** fallback decision in
`docs/PLAN.md` §4. A crate that is unmaintained, Windows-incompatible, or
missing a required feature is flagged explicitly in
[Gate G1 impact](#gate-g1-impact-and-risk-flags).

## Upstream inventory (tag + release date + licence URL)

| Crate | Reviewed release | Released | Upstream repo | Licence (upstream file) |
| --- | --- | --- | --- | --- |
| cpal | 0.18.2 | 2026-08-16 | <https://github.com/RustAudio/cpal> | Apache-2.0 — <https://github.com/RustAudio/cpal/blob/master/LICENSE> |
| symphonia | 0.6.1 | 2026-08-13 | <https://github.com/pdeljanov/Symphonia> | MPL-2.0 — <https://github.com/pdeljanov/Symphonia/blob/main/LICENSE> |
| rubato | 5.1.0 | 2026-11-12 | <https://github.com/HEnquist/rubato> | MIT OR Apache-2.0 — <https://github.com/HEnquist/rubato/blob/master/LICENSE.txt> |
| midly | 0.5.3 | 2023-01-01 | <https://github.com/kovaxis/midly> (crates.io redirects the old `negamartin/midly` URL here) | Unlicense — <https://github.com/kovaxis/midly/blob/master/LICENSE> |
| rustysynth | 1.3.8 | 2026-10-20 | <https://github.com/sinshu/rustysynth> | MIT — <https://github.com/sinshu/rustysynth/blob/main/LICENSE.txt> |
| ebur128 | 0.1.11 | 2026-10-26 | <https://github.com/sdroege/ebur128> | MIT — <https://github.com/sdroege/ebur128/blob/main/LICENSE> |
| rtrb | 0.4.1 | 2026-10-25 | <https://github.com/mgeier/rtrb> | MIT OR Apache-2.0 — <https://github.com/mgeier/rtrb/blob/main/LICENSE-APACHE> / <https://github.com/mgeier/rtrb/blob/main/LICENSE-MIT> |
| assert_no_alloc | 1.1.2 | 2021-08-03 | <https://github.com/Windfisch/rust-assert-no-alloc> | BSD-1-Clause — <https://github.com/Windfisch/rust-assert-no-alloc/blob/master/LICENSE> |
| local-ip-address | 0.6.13 | 2026-05-19 | <https://github.com/LeoBorai/local-ip-address> | MIT OR Apache-2.0 — <https://github.com/LeoBorai/local-ip-address/blob/main/LICENSE-APACHE> / <https://github.com/LeoBorai/local-ip-address/blob/main/LICENSE-MIT> |

`crates.io` `max_stable_version` was used, not a pre-release. `rtrb` has
older 0.3.x releases republished after 0.4.x; resolve the workspace to
`0.4.1`, not `0.3.6`.

## Relevant features/files

One row per crate. This table is the combined “relevant features/files”
section allowed by the ticket; per-crate detail follows in later sections.

| Crate | Relevant upstream files / features |
| --- | --- |
| cpal | `README.md` backend matrix; `src/host/` per-OS hosts; CoreAudio backend on macOS, WASAPI backend on Windows; optional `asio`, `jack`, `realtime` features; device enumeration + default I/O config + stream build. |
| symphonia | `README.md` format/codec support matrix; `symphonia-core` traits (`FormatReader`, `Decoder`, `Signal`); feature-gated `symphonia-format-*` and `symphonia-codec-*`; gapless flags in `FormatOptions`. |
| rubato | `README.md` resampler selection guide; synchronous `Fft` resampler (fixed ratio); asynchronous `Async` `new_sinc`/`new_poly` (ratio can change while running); `Slip` for tiny clock drift; v5 input/output via `audioadapter` / `audioadapter-buffers` (`Adapter`, `AdapterMut`, `SequentialSliceOfVecs`). |
| midly | `Smf::parse` / `Smf::save`, `LiveEvent::parse`; zero-copy `MetaMessage` incl. `Text` (FF 01) and `Lyric` (FF 05); optional `no_std`/no-`alloc`; `parallel` (rayon) and `strict` features; raw bytes preserved. |
| rustysynth | `SoundFont` loader, `MidiFileSequencer`, `Synthesizer`; `SoundFontSampledata` PCM reader; `midifile.rs` parser; README claims real-time/offline, dynamic tempo, std-only deps. SF2 PCM only; SF3 (OggS) rejected with `UnsupportedSampleFormat`. |
| ebur128 | `EbuR128` analyzer; M/S/I loudness modes (EBU TECH 3341), loudness range (TECH 3342), true-peak scanning; all sample rates via recalculated filters; optional C API (`capi`) and high-precision true peak (`precision-true-peak`). |
| rtrb | `RingBuffer::new(capacity)` split into `Producer`/`Consumer`; `push`/`pop` are wait-free and do not allocate once the buffer exists; `no_std` with `alloc`; `std` feature only for error types. |
| assert_no_alloc | `AllocDisabler` as `#[global_allocator]`; `assert_no_alloc(|| …)` guard using thread-local counter; `permit_alloc` escape hatch; `PermitDrop`; features `warn_debug`, `warn_release`, default `disable_release`. |
| local-ip-address | `local_ip()` (one address) and `list_afinet_netifas()` (all IPv4/IPv6 interfaces); Linux Netlink, BSD/macOS `getifaddrs`, Windows adapter table. |

## Reusable libs/modules/algorithms

- **cpal** — use as the device-output layer only. It owns host/device/stream
  lifecycle and delivers fixed buffers on an OS audio thread; it deliberately
  does **not** mix, resample, or convert formats. KUMA's `Mixer`, gain ramps,
  limiter, and command queue stay in `kuma-audio`. Build one output stream per
  device, consume from an `rtrb`/lock-free queue, and rebuild the stream on
  device loss.
- **symphonia** — decode local files on an A02 preparation worker, not in the
  callback. Use `FormatReader` → `Decoder` → convert to the mixer's planar
  `f32` layout. Enable only needed codecs/formats to keep binary size down.
  Symphonia supplies gapless trim flags for formats where it supports them;
  do not assume gapless for all containers/codecs.
- **rubato** — sample-rate conversion on the preparation worker (or a
  dedicated streaming stage) into the output device's rate. For KUMA A03 use
  `Fft` for fixed file→device conversion; use `Async` only if a live ratio
  needs tracking. It is **not** a pitch-preserving time-stretcher: changing
  the ratio changes pitch and speed together. Pitch shift with preserved
  tempo belongs to the Signalsmith Stretch / R07 decision, not to rubato.
- **midly** — SMF parsing only. It exposes delta ticks and raw meta bytes; KUMA
  must build the tempo map, merge tracks, schedule notes, and decode Text/
  Lyric bytes into a Thai Unicode lyric timeline. Zero-copy borrows mean the
  file bytes must outlive the parsed events (copy or keep the source buffer).
- **rustysynth** — SF2 renderer behind a `MidiRenderer` adapter (see R05).
  Load SoundFont and pre-build renderer/sequencer/buffers off-thread; render
  prepared state into callback buffers; send all-notes-off and reset
  sustain/controllers on stop/handoff (A04). Parse `.kar` lyrics separately
  with midly; rustysynth discards Text/Lyric metadata.
- **ebur128** — measurement only: integrated/momentary/short-term loudness,
  LRA, and true peak for A05/A07 metrics and normalization decisions. It is
  not a limiter. KUMA still needs its own peak limiter/headroom stage.
- **rtrb** — the real-time-safe handoff primitive: UI/control → audio callback
  command queue and worker → callback prepared-audio queue. Preallocate at
  startup; only `push`/`pop` on the hot path.
- **assert_no_alloc** — test/debug guard around `process()` in A01, per the
  plan. Install it as the global allocator only in test/debug builds; it
  cannot coexist with another global allocator (e.g. mimalloc/jemalloc).
- **local-ip-address** — D07 LAN URL/QR. Prefer `list_afinet_netifas()` and
  choose a private IPv4 address on the interface that can reach the LAN; do
  not blindly trust `local_ip()` (VPN/loopback/virtual adapters). No public or
  NAT reachability check.

## License

All licences verified against the upstream licence files linked in the table
above. `crates.io` license strings agreed with the files except where a dual
licence is expressed as a wrapper file (`rubato`, `rtrb`, `local-ip-address`).

| Crate | Licence | Obligations / notes for KUMA |
| --- | --- | --- |
| cpal | Apache-2.0 (<https://github.com/RustAudio/cpal/blob/master/LICENSE>) | Permissive; keep NOTICE/licence text. Apache-2.0 includes a patent grant and requires marking modified files. ASIO SDK (not cpal) has separate Steinberg terms. |
| symphonia | MPL-2.0 (<https://github.com/pdeljanov/Symphonia/blob/main/LICENSE>): file-level copyleft | Unmodified library can be distributed with KUMA under KUMA's terms. Modifications to MPL-covered files must be published under MPL. Keep source available for those files. Not GPL/AGPL. |
| rubato | MIT OR Apache-2.0 (<https://github.com/HEnquist/rubato/blob/master/LICENSE.txt>) | Choose either; permissive. Keep notice. |
| midly | Unlicense (<https://github.com/kovaxis/midly/blob/master/LICENSE>): public domain dedication | No attribution required; still record it in the licence inventory. |
| rustysynth | MIT (<https://github.com/sinshu/rustysynth/blob/main/LICENSE.txt>) | Permissive; keep copyright/permission notice. SoundFont assets are separately licensed. |
| ebur128 | MIT (<https://github.com/sdroege/ebur128/blob/main/LICENSE>) | Permissive; keep notice. Rust port of libebur128; same result set as the C library. |
| rtrb | MIT OR Apache-2.0 (<https://github.com/mgeier/rtrb/blob/main/LICENSE-APACHE>, <https://github.com/mgeier/rtrb/blob/main/LICENSE-MIT>) | Choose either; permissive. |
| assert_no_alloc | BSD-1-Clause (<https://github.com/Windfisch/rust-assert-no-alloc/blob/master/LICENSE>) | Permissive; retain copyright notice and disclaimer. |
| local-ip-address | MIT OR Apache-2.0 (<https://github.com/LeoBorai/local-ip-address/blob/main/LICENSE-APACHE>, <https://github.com/LeoBorai/local-ip-address/blob/main/LICENSE-MIT>) | Choose either; permissive. |

None of these is GPL/AGPL, so none forces the Gate G1 licence downgrade that
FluidSynth's LGPL path would. The only licence watch-item is ASIO if cpal's
`asio` feature were ever enabled (Steinberg SDK redistribution/LLVM build).

## Maintenance status

| Crate | Status on 2026-12-05 | Signal |
| --- | --- | --- |
| cpal | Active | 0.18.2 released 2026-08-16; repo pushed 2026-12-04; ~4.0k stars, 118 open issues. |
| symphonia | Active | 0.6.1 released 2026-08-13; repo pushed 2026-12-01; ~3.5k stars, 130 open issues. |
| rubato | Active | 5.1.0 released 2026-11-12; repo pushed 2026-11-12; only 1 open issue. Note the v5 `audioadapter` API migration. |
| midly | **Slow / stale** | Last crates.io release 0.5.3 on 2023-01-01; repo last push 2024-07-03; not archived. Feature-complete and widely depended on, but no 2025–2026 release. Flag for supply-chain review, not for replacement yet. |
| rustysynth | Active | 1.3.8 released 2026-10-20; repo pushed 2026-10-20; 6 open issues. |
| ebur128 | Active | 0.1.11 released 2026-10-26; repo pushed 2026-10-27; passes EBU TECH 3341/3342 tests per README. |
| rtrb | Active | 0.4.1 released 2026-10-25; repo pushed 2026-11-01; 12 open issues. |
| assert_no_alloc | **Low maintenance / stable** | Last release 1.1.2 on 2021-08-03; repo last push 2023-08-09. Small, stable, test-only crate; treat as frozen rather than abandoned. |
| local-ip-address | Active | 0.6.13 released 2026-05-19; repo pushed 2026-12-02. |

Two flags for R10/LICENSES: **midly** (slow) and **assert_no_alloc** (low
maintenance). Neither is a blocker by itself; both are small, single-purpose,
and can be vendored/forked if needed. Do not silently upgrade midly's
`parallel` feature — it pulls rayon into the audio engine.

## macOS ARM64 + Windows x64 compatibility

| Crate | macOS ARM64 (Apple Silicon) | Windows x64 | Notes |
| --- | --- | --- | --- |
| cpal | Yes, CoreAudio host. **Requires macOS 14.2+** for 0.18.x (14.6+ for loopback recording). | Yes, WASAPI shared mode; Windows 10+; ASIO optional/feature-gated. | Pure Rust FFI to system frameworks. Apple Silicon native. No exclusive-mode WASAPI API in cpal. |
| symphonia | Yes (pure Rust). | Yes (pure Rust). | No native codec dependency; SIMD features are optional. |
| rubato | Yes (pure Rust). | Yes (pure Rust). | Requires Rust 1.87 (MSRV) for 5.1.0. |
| midly | Yes (pure Rust, `no_std` capable). | Yes (pure Rust). | MSRV not declared; old edition 2018. |
| rustysynth | Yes (pure Rust, no deps). | Yes (pure Rust, no deps). | SF2 only; see limitations. |
| ebur128 | Yes (pure Rust; C API optional). | Yes (pure Rust; C API optional). | No native libebur128 link required. |
| rtrb | Yes (pure Rust). | Yes (pure Rust). | MSRV 1.38 for 0.4.1. |
| assert_no_alloc | Yes (pure Rust global allocator). | Yes (pure Rust global allocator). | Uses `std::alloc::System`; platform-independent. |
| local-ip-address | Yes (`getifaddrs`). | Yes (Win32 adapter table). | Windows support added in 0.3.0; current 0.6.x fine. |

Compile the actual lockfile on both CI targets (`macos-14`, `windows-latest`)
as F02 requires; the table is source-portability evidence, not a real-device
audio guarantee.

## Runtime deps

- **cpal**: system audio frameworks/libraries (CoreAudio on macOS, WASAPI on
  Windows). No audio codec/resampler/mixer. Optional ASIO/JACK add external
  SDKs. `realtime` feature raises callback priority (Windows/Android/Linux).
- **symphonia**: no native deps; pulls only the feature-gated format/codec
  sub-crates plus small utility crates.
- **rubato**: v5 adds `audioadapter` and `audioadapter-buffers`; `fft_resampler`
  is on by default; no native FFT dependency.
- **midly**: none by default; optional `rayon` via `parallel`.
- **rustysynth**: no non-std dependencies; KUMA must supply the SF2 asset.
- **ebur128**: none by default; optional C API build via `cargo-c`.
- **rtrb**: none; `std` feature only changes error types.
- **assert_no_alloc**: none; it *is* the global allocator wrapper.
- **local-ip-address**: OS networking APIs only; no daemon.

## Latency/perf notes

- **cpal** does not define latency. It depends on the OS backend, shared-mode
  period, and requested buffer size. Shared-mode WASAPI and CoreAudio add
  device/system buffering. A06 must measure real underruns, gap samples, and
  CPU on actual devices, not infer from cpal docs. The callback is the
  real-time boundary: no allocation, locking, I/O, or logging (guardrail 7).
  Use `rtrb` for command handoff and `assert_no_alloc` in tests.
- **symphonia** is fast enough to decode ahead on a worker; do not decode in
  the callback. Preload and buffer whole tracks or large chunks for A02/A05.
  Gapless trim must be applied from the codec/container metadata; MP4/AAC are
  not gapless in the current matrix.
- **rubato** trades CPU for quality: `Fft` is fast/fixed-ratio; `Async::Sinc`
  is most CPU-heavy; `Async::Poly` is cheapest with some aliasing. Sinc
  resamplers add filter latency and require chunked processing. Preallocate
  and reuse adapters to stay allocation-free during processing.
- **midly** is very fast (zero-copy, optional parallel). Parsing is not the
  bottleneck; scheduling and Thai text decoding are KUMA work.
- **rustysynth** cost scales with SoundFont size, active voices, effects,
  sample rate, and callback frames. No published benchmark or allocation
  contract. Measure SF2 load time and steady-state CPU on both OSes.
- **ebur128** is lightweight for M/S/I metering; true-peak scanning adds
  oversampling cost. It is a measurement pass, not a real-time limiter.
- **rtrb** push/pop are wait-free and allocation-free; capacity is fixed.
  Producer/consumer contention and cache-line layout dominate performance.
- **assert_no_alloc** adds overhead only while the guard is active and (by
  default) is compiled out of release builds. It is for tests/debug, not
  shipping CPU budgets.
- **local-ip-address** is a one-shot enumeration cost at startup/refresh; not
  a hot path.

## Integration complexity

- **cpal**: medium. Device/stream lifecycle, sample-format selection, device
  loss, and platform differences (shared-mode WASAPI, CoreAudio device
  changes) are the hard parts. The crate is low-level by design.
- **symphonia**: low–medium. Straightforward decode loop, but feature
  selection, channel/layout conversion, and gapless trim need care.
- **rubato**: medium for v5 because of the new `audioadapter` API and chunk
  sizing; low once the adapter types are wrapped.
- **midly**: low for parsing; medium for the tempo map/lyric timeline KUMA
  must build on top.
- **rustysynth**: low–medium behind an adapter; SF3 routing, malformed-file
  limits, and lyric extraction are the extra work.
- **ebur128**: low. Feed interleaved/planar frames and read metrics.
- **rtrb**: low. Preallocate, split, and respect SPSC.
- **assert_no_alloc**: low in tests, but it must be the sole global allocator
  in that build.
- **local-ip-address**: low. The real work is choosing the right interface
  and formatting/QR-encoding candidate URLs.

## Known limitations

- **cpal**
  - No resampling, mixing, format conversion, or channel remap; KUMA supplies
    all of that.
  - WASAPI backend is shared-mode; cpal exposes no exclusive-mode/low-latency
    WASAPI option. System mix format/period applies.
  - ASIO is feature-gated and needs the Steinberg ASIO SDK, LLVM/Clang, and
    Visual Studio; the SDK is not freely redistributable, so it is a poor CI
    default. Use WASAPI shared mode for A06.
  - No built-in hotplug/default-device-change handling; streams error on
    unplug/device change and must be rebuilt.
  - cpal 0.18.x raises the macOS floor to 14.2 (14.6+ for loopback). If KUMA
    must support older macOS, pin an older cpal or accept the floor.
  - `default_output_config()` can return a format the device later refuses to
    open on some Windows drivers; implement format fallback and surface a
    clear error.
- **symphonia**
  - Not every codec is gapless or even implemented: MP4/ISO demux and AAC-LC
    are marked **not gapless**; HE-AAC/HE-AACv2, Opus, and WavPack are not
    implemented in 0.6.1. MP3/FLAC/WAV/Vorbis/ALAC are gapless per the matrix.
  - Container support ≠ codec support; enable features deliberately.
  - Audio only (no video decode); fine for KUMA's audio path.
  - MPL-2.0 is file-level copyleft: modified MPL files must be shared.
- **rubato**
  - Resampling is not pitch-preserving time-stretch. Tempo/pitch adjustment
    must be a separate stage (Signalsmith Stretch, R07), or pitch and speed
    move together.
  - Sinc resamplers add latency and CPU; FFT is fixed-ratio only.
  - v5 API migration (`audioadapter`) is a breaking change from older examples.
- **midly**
  - Parsing only: no tempo map, no scheduling, no lyric/encoding handling.
    Text/Lyric meta events are raw bytes; Thai requires KUMA's encoding and
    Unicode-normalization policy.
  - Last release 2023-01; repo last push 2024-07. Feature-complete but stale.
  - `parallel` pulls rayon; avoid it in the audio crate.
- **rustysynth**
  - **SF3 (Ogg Vorbis-compressed SoundFont) is explicitly unsupported**; SF2
    PCM only. An SF3 requirement activates the Gate G1 FluidSynth fallback.
  - Discards Text/Lyric meta events, so it cannot drive `.kar` lyric timing.
  - No published allocation/performance contract; malformed input needs
    size/structure limits.
- **ebur128**
  - Measurement only; it does not limit peaks or normalize audio. A05 still
    needs a limiter/headroom stage.
  - Integrated loudness requires a full program; true peak costs more CPU.
- **rtrb**
  - Single-producer/single-consumer only; no multi-producer or blocking.
  - Fixed preallocated capacity; overflow/underflow must be handled explicitly.
- **assert_no_alloc**
  - Test/debug only; default `disable_release` makes it a no-op in release.
  - Cannot coexist with another `#[global_allocator]`.
  - Per-thread flag: allocations on other threads are not detected while the
    guard is active on the audio thread.
  - Low maintenance since 2021/2023; stable but frozen.
- **local-ip-address**
  - `local_ip()` may return VPN/loopback/virtual/container interfaces; it does
    not choose the best LAN address or verify reachability.
  - No public/NAT IP detection. D07 must enumerate, filter RFC1918 IPv4,
    offer multiple candidates, and let the host pick if ambiguous.

## Recommended integration strategy

1. **Output (A06):** cpal 0.18.x WASAPI shared mode on Windows and CoreAudio
   on macOS. Own device selection, format fallback, stream rebuild on device
   loss, and underrun counters in `kuma-audio`. Do not use ASIO in CI or as a
   default. Treat the cpal callback as the real-time boundary (no alloc/lock/
   I/O/log); move work to the A02 worker and hand off through `rtrb`.
2. **Decode (A03):** symphonia on the preparation worker. Enable only needed
   formats/codecs. Convert to the mixer layout and apply gapless trim where the
   matrix supports it. Do **not** promise gapless for MP4/AAC; the A05 gapless
   assertion must be limited to formats whose metadata provides trim.
3. **Resample (A03):** rubato 5.1 on the preparation worker using `Fft` for
   fixed file→device rates. Keep `audioadapter` behind KUMA's own buffer type.
   Do not use rubato for pitch-preserving tempo changes.
4. **MIDI (A04):** midly 0.5.3 for SMF parsing and raw Text/Lyric bytes.
   Build the tempo map, note schedule, and Thai lyric timeline in KUMA. Use
   rustysynth 1.3.8 for **SF2** rendering; keep the SF3/FluidSynth boundary
   explicit. Reset all notes/sustain/controllers on stop/handoff.
5. **Metering (A05/A07):** ebur128 0.1.11 for loudness/LRA/true peak metrics;
   add KUMA's own limiter and headroom stage.
6. **D07 LAN:** local-ip-address 0.6.13 `list_afinet_netifas()`, filter to
   private IPv4, expose all candidates, and format the pairing URL/QR in Rust;
   never assume a single `local_ip()` is correct.
7. **Testing (A01):** rtrb for the lock-free queue; assert_no_alloc around
   `process()` in debug/test builds only. If KUMA later adopts a custom global
   allocator, replace assert_no_alloc rather than stacking allocators.

## Tauri 2 webview media playback caveats

This subsection is the concrete input for **A08**. Tauri 2 uses two different
webview engines and two different production origins, so local `<video>` and
YouTube IFrame behave differently on macOS and Windows. Findings below are
from Tauri/wry source and public reports; A08 must still reproduce them on the
actual target machines.

### Origin and protocol map

| Context | macOS (WKWebView) | Windows (WebView2) |
| --- | --- | --- |
| Dev server | `http://localhost:1420` (or Vite port) | `http://localhost:1420` |
| Production default | `tauri://localhost` (custom scheme) | `http://tauri.localhost` (`https://tauri.localhost` when `useHttpsScheme` is set) |
| Asset protocol | `asset://localhost/<path>` | `https://asset.localhost/<path>` |
| Referer sent to YouTube | **No** — browsers do not send a Referer from a non-http(s) origin; `tauri://` has no HTTP referrer to send | Possibly yes because `*.tauri.localhost` is an http(s) origin, but public reports say production embedding still fails; **verify in A08** |

Use `convertFileSrc()` for asset URLs; never hardcode `asset://localhost` on
Windows. Keep CSP `media-src`/`img-src`/`frame-src` in sync with the chosen
protocol.

### Local `<video>` playback

**WKWebView (macOS).** WebKit has two media pipelines: a native, optimized
pipeline for `http(s)`, `blob:`, and (when allowed) `file://`, and a generic
custom-scheme pipeline for `tauri://`/`asset://`. On the custom-scheme path,
every seek is a Range request through the scheme handler; public measurements
report roughly 90–300 ms per seek even when the handler reads bytes instantly.
The Tauri asset protocol does support Range, so playback works, but seeking is
slower than native HTTP. For a karaoke video synced to an external audio clock,
serve local media over `http://127.0.0.1:<port>` with real `206 Partial
Content` / `Content-Range` / `Accept-Ranges: bytes`, or serve the frontend and
media from the same local HTTP origin so WebKit takes the native pipeline.
Codecs are OS/AVFoundation: H.264 and HEVC in MP4 are the safe choice; WebM/
VP9/AV1 support is macOS-version-dependent. Use muted local video and drive
`currentTime` corrections from the Rust audio clock; do not take audio from the
video element.

**WebView2 (Windows).** Chromium media stack: H.264/MP4, VP8/VP9/WebM, and
Opus are broadly supported; AV1 depends on the installed Edge/WebView2 runtime
and hardware. Seeking still requires Range responses; serve `206` from the
asset protocol or a local HTTP server, and keep the body chunk capped (some
examples cap at 32 MB because WebView2 requests very large ranges). Avoid
`file://` (cross-origin from the Tauri page). Use muted video plus external
clock correction, same as macOS.

**Both.** Range support is the critical feature, not the URL scheme itself.
Custom schemes must answer `Range` with `206`, or `<video>` may load a black
frame or fail to seek. CSP must allow the chosen media origin. Local video is
muted by design for KUMA sync, which also avoids most autoplay restrictions.

### YouTube IFrame embedding

**Concrete failure mode (late 2025 onward).** YouTube now requires the embed
request to identify its embedding origin via the HTTP `Referer`. When it is
missing, the player shows **Error 153 “Video player configuration error.”**
This is documented in YouTube's Required Minimum Functionality page and hit
many apps when enforcement tightened.

- **macOS production (`tauri://localhost`)**: browsers are spec-forbidden from
  sending a Referer for non-http(s) origins, so the embed fails in production
  even though it works in dev at `http://localhost:1420`. This is reported in
  `tauri-apps/tauri#14422`, `sftwrdotdev/Markpad#230`, and the Webstarted
  write-up.
- **Windows production (`http(s)://tauri.localhost`)**: the origin is http(s),
  so in theory a Referer exists. However, a 2026 field report (Markpad) says
  Windows production embedding was also broken when tested. Treat Windows as
  **unverified/possibly broken** until A08 records error codes on a real
  WebView2 runtime.
- **Independent of origin**: some music videos are not embeddable by the
  content owner (errors 150/153), and YouTube content policy can change. A08
  must test real karaoke/MV IDs, not one arbitrary video.
- **Offline/LAN**: the YouTube IFrame needs network and Google's player; it
  cannot work in the LAN fallback. KUMA must switch media source to local
  audio/video when offline.

**Configurations that are known/claimed to work (A08 must verify):**

1. **Serve the production frontend over localhost HTTP** (e.g.
   `tauri-plugin-localhost` or a bundled axum server) so the page origin is
   `http://localhost:<port>`, which YouTube accepts (dev mode proves this).
   The 2025 report says this broke Tauri IPC because external URLs are
   untrusted; in Tauri 2 the fix is to grant the remote origin IPC access via a
   capability with `remote.urls` (see Tauri 2 "Remote API Access"), not to
   abandon IPC. Test `invoke()` from that origin before adopting.
2. **Frame a wrapper page hosted on a real HTTPS domain you control.** The
   wrapper sends `Referrer-Policy: strict-origin-when-cross-origin` and embeds
   YouTube; the Tauri app frames the wrapper. The player sees your domain as
   the embedder. This is the workaround used by Webstarted's Tauri app and the
   `fl-studio-manager` PR. It adds one small hosted page but keeps Tauri's
   default origin.
3. **Set `origin`/`enablejsapi=1`** on the embed and keep
   `Referrer-Policy: strict-origin-when-cross-origin`; remove any `noreferrer`
   / `no-referrer` that suppresses the header. This is necessary but not
   sufficient when the parent origin is `tauri://`.
4. **Degrade**: show a thumbnail (`img.youtube.com/vi/<id>/hqdefault.jpg`) and
   open the video in the system browser, or use local media. This is the
   lowest-risk fallback and should ship if A08 cannot make embedding reliable.

Run the YouTube embed through the official IFrame Player API only. No ad
skipping/blocking or restriction bypass (guardrail 4). Validate pasted URLs
with the R01 oEmbed check before creating a player.

### Autoplay policy differences

- **WKWebView (macOS)**: wry can set
  `mediaTypesRequiringUserActionForPlayback = none` when the Tauri webview's
  `autoplay` attribute is enabled. That works for **same-origin** muted local
  media. It does **not** override WebKit's cross-origin iframe policy: a
  YouTube iframe still needs a user gesture originating inside that iframe
  before programmatic `playVideo()` works. A gesture in the parent Tauri page
  does not propagate to the cross-origin YouTube frame; async callbacks
  (`onReady`, `setTimeout`, `await`) lose gesture context. This is a platform
  security decision, not a Tauri bug. Muted local `<video>` autoplay is fine.
- **WebView2 (Windows)**: wry appends
  `--autoplay-policy=no-user-gesture-required` to the WebView2 browser
  arguments when `autoplay` is enabled. Chromium then generally permits
  programmatic playback, including the YouTube iframe, but actual behaviour
  still depends on YouTube's player and the content. Muted local video is the
  safe baseline; unmuted autoplay should be treated as best-effort.
- **KUMA design implication**: mute video and let the Rust audio engine be the
  clock on both OSes. For YouTube, if autoplay is required, test it on both
  webviews and keep a click-to-start/countdown gesture fallback for macOS.

### A08 experiment matrix (record exact results)

For each cell record: start latency, seek latency, autoplay result, YouTube
error code, and whether Tauri IPC works.

| # | Platform | Page origin | Local video source | YouTube embedding |
| --- | --- | --- | --- | --- |
| 1 | macOS ARM64 | dev `http://localhost:1420` | asset protocol | direct `youtube.com/embed` |
| 2 | macOS ARM64 | production `tauri://localhost` | asset protocol | direct `youtube.com/embed` (expect 153) |
| 3 | macOS ARM64 | production via localhost HTTP + remote IPC capability | `127.0.0.1` 206 Range server | direct embed via localhost origin |
| 4 | macOS ARM64 | production `tauri://localhost` | `127.0.0.1` 206 Range server | HTTPS wrapper page |
| 5 | Windows x64 | dev `http://localhost:1420` | asset protocol | direct embed |
| 6 | Windows x64 | production `http(s)://tauri.localhost` | asset protocol / local server | direct embed (verify 153 or success) |
| 7 | Windows x64 | production via localhost HTTP + remote IPC capability | `127.0.0.1` 206 Range server | direct embed via localhost origin |
| 8 | Both | production | local video muted, synced to external clock | YouTube muted/click-to-start fallback |

Also test: WebM/VP9 vs MP4/H.264 local files; a non-embeddable music video;
offline (Wi-Fi off) for LAN fallback; and Tauri IPC (`invoke`) from every
origin that is tried.

### A08 recommended starting point

Start with the **localhost-HTTP production origin + remote IPC capability**
route because it fixes both the YouTube Referer and WebKit's native media
pipeline with one architecture. If A08 shows YouTube still fails there, fall
back to the **HTTPS wrapper page** for YouTube only, keeping local video on the
localhost/`127.0.0.1` Range server. If neither is reliable, ship the
thumbnail/open-external degradation and keep local media as the primary karaoke
path. Do not claim "YouTube works in the app" until A08 has recorded real
macOS and Windows results.

## Gate G1 impact and risk flags

- **rustysynth SF3 is unsupported.** This is the clearest trigger for the
  planned Gate G1 fallback: if KUMA needs SF3 SoundFonts or rustysynth misses
  CPU/robustness targets, switch the MIDI adapter to dynamically linked
  FluidSynth via FFI (LGPL, external .so/.dll). Keep the adapter boundary so
  this is a swap, not a rewrite.
- **cpal WASAPI/ASIO.** cpal works on Windows x64 via WASAPI shared mode, but
  there is no exclusive-mode/low-latency WASAPI API in cpal, and ASIO is a
  gated, non-redistributable SDK build. Do not make ASIO a Gate G1 requirement;
  measure WASAPI shared-mode underruns on real hardware first. If shared-mode
  latency is unacceptable, that is a device/latency problem to evaluate against
  the audio engine design, not automatically a FluidSynth fallback trigger.
- **cpal macOS floor.** 0.18.x requires macOS 14.2+. If KUMA must support older
  macOS, pin an older cpal and re-check. This is a product-support decision,
  not a synth fallback.
- **symphonia gapless gaps.** MP4/AAC are not gapless in 0.6.1; Opus/HE-AAC
  are not implemented. The A05 "0 gap frames" assertion must be scoped to
  formats with trim metadata (MP3/FLAC/WAV/Vorbis/ALAC), or KUMA must own
  encoder-delay/padding trimming. Do not claim gapless for arbitrary local
  files.
- **rubato is not a time-stretcher.** It cannot satisfy pitch-preserving tempo
  change; that remains a Signalsmith Stretch / R07 integration. Do not let the
  A03 "resample" scope expand into tempo/pitch claims.
- **midly slow maintenance.** Not a blocker: the crate is feature-complete and
  permissive. Pin 0.5.3, vendor/fork if a fix is ever needed, and keep parsing
  out of the real-time thread.
- **assert_no_alloc low maintenance and single-allocator constraint.** Fine as
  a test-only crate. If KUMA adopts a custom allocator for production, do not
  stack them; replace the test harness.
- **Tauri/YouTube is the highest A08 risk.** macOS `tauri://` cannot send a
  Referer by spec; Windows production is unverified and reported broken by at
  least one 2026 app. Plan the localhost-HTTP or HTTPS-wrapper route and keep a
  degradation path. This affects the product's YouTube source, not the Rust
  audio stack.

## Classification

| Crate / area | Classification | Reason |
| --- | --- | --- |
| cpal | **Direct dependency** | Apache-2.0, active, CoreAudio + WASAPI, fits the device-output boundary. |
| symphonia | **Direct dependency** | MPL-2.0, active, pure Rust, covers local audio formats; scope gapless claims. |
| rubato | **Direct dependency** | MIT/Apache-2.0, active, allocation-free processing; use for sample-rate conversion only. |
| midly | **Direct dependency** | Unlicense, feature-complete SMF parser; slow maintenance but low risk. |
| rustysynth | **Direct dependency (SF2 primary candidate)** | MIT, pure Rust; SF3 unsupported → FluidSynth fallback boundary. |
| ebur128 | **Direct dependency** | MIT, active, EBU R128 measurement; pair with KUMA limiter. |
| rtrb | **Direct dependency** | MIT/Apache-2.0, real-time-safe SPSC handoff. |
| assert_no_alloc | **Direct dependency (test/debug only)** | BSD-1-Clause; test-time allocation guard, not production. |
| local-ip-address | **Direct dependency** | MIT/Apache-2.0, active LAN interface enumeration for D07. |
| Tauri 2 webview media | **Architecture + spike reference** | Not a library dependency; A08 must decide origin/referrer and local-video serving strategy. |

## Sources

- cpal: <https://crates.io/crates/cpal>, <https://github.com/RustAudio/cpal>,
  README backend/MSRV matrix and ASIO build guide.
- symphonia: <https://crates.io/crates/symphonia>,
  <https://github.com/pdeljanov/Symphonia>, README format/codec/gapless matrix.
- rubato: <https://crates.io/crates/rubato>,
  <https://github.com/HEnquist/rubato>, README resampler guide and real-time
  notes.
- midly: <https://crates.io/crates/midly>,
  <https://github.com/kovaxis/midly>, README feature list.
- rustysynth: <https://crates.io/crates/rustysynth>,
  <https://github.com/sinshu/rustysynth>, README and source.
- ebur128: <https://crates.io/crates/ebur128>,
  <https://github.com/sdroege/ebur128>, README and EBU compliance notes.
- rtrb: <https://crates.io/crates/rtrb>,
  <https://github.com/mgeier/rtrb>, README.
- assert_no_alloc: <https://crates.io/crates/assert_no_alloc>,
  <https://github.com/Windfisch/rust-assert-no-alloc>, README.
- local-ip-address: <https://crates.io/crates/local-ip-address>,
  <https://github.com/LeoBorai/local-ip-address>, README.
- Tauri 2 remote IPC capabilities: <https://v2.tauri.app/security/capabilities/>
  (Remote API Access).
- YouTube Required Minimum Functionality (Referer/origin):
  <https://developers.google.com/youtube/terms/required-minimum-functionality>.
- YouTube Error 153 / Tauri reports:
  <https://github.com/tauri-apps/tauri/issues/14422>,
  <https://github.com/sftwrdotdev/Markpad/issues/230>,
  <https://tools.webstarted.com/blog/youtube-embed-error-153>.
- wry autoplay/media source:
  <https://github.com/tauri-apps/wry/blob/dev/src/wkwebview/mod.rs>,
  <https://github.com/tauri-apps/wry/blob/dev/src/webview2/mod.rs>.
- WebKit media/autoplay and Tauri local-media seeking reports:
  <https://developer.apple.com/documentation/webkit/wkwebviewconfiguration/mediatypesrequiringuseractionforplayback>,
  <https://gist.github.com/uoziod/c9bdddff4e452d851d92f9a7f755fd2f>,
  <https://deepwiki.com/tauri-apps/wry/5.5-media-streaming>.
