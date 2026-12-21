# License and Reuse Inventory (R10)

Research snapshot: 2026-12-05. This file records intended dependency/reuse decisions from `docs/REFERENCE_RESEARCH.md` and `docs/research/*.md`. It is an engineering inventory, not legal advice. Verify licence terms again before adding, vendoring, linking, or distributing any component.

## Guardrail check

- No project classified **GPL** or **AGPL** is listed as a Direct dependency or Authorized code reuse below.
- GPL/AGPL projects identified in research (Mixxx, UltraStar Deluxe, Performous, aubio, Essentia, JUCE AGPL path) appear only under **Reference only, no code copied**.

## Direct dependencies / Authorized code reuse

| Component | License (verified upstream) | Classification | Linking / use mode | Obligations / notes |
|---|---|---|---|---|
| `@supabase/supabase-js` (Supabase JS client) | MIT — <https://github.com/supabase/supabase-js/blob/master/LICENSE> | Direct dependency | JS package dependency (bundled by web app build) | Keep MIT copyright/permission notice in distributed source/substantial copies; review pinned version before adoption. |
| Kanit font (Regular–Black TTF, bundled in `apps/desktop/ui/src/assets/fonts` and `apps/user-panel/src/assets/fonts`) | SIL Open Font License 1.1 — <https://github.com/cadsondemak/kanit/blob/master/OFL.txt> | Bundled asset | Font files served with the UIs | May be bundled and redistributed; keep the OFL notice; the font must not be sold on its own and the reserved name stays with the original. |
| `qrcode.react` | ISC — <https://github.com/zpao/qrcode.react/blob/main/LICENSE> | Direct dependency | JS package dependency (bundled) | Retain ISC notice/permission text as required. |
| `jsqr` | Apache-2.0 — <https://github.com/cozmo/jsQR/blob/master/LICENSE> | Direct dependency | JS package dependency (bundled) | Preserve Apache-2.0 license/NOTICE obligations; mark modifications if any. |
| `cpal` | Apache-2.0 — <https://github.com/RustAudio/cpal/blob/master/LICENSE> | Direct dependency | Rust crate (linked into desktop binary) | Keep license/NOTICE; Apache-2.0 patent grant applies; do not enable ASIO without separate Steinberg SDK legal/build review. |
| `symphonia` (+ selected format/codec crates) | MPL-2.0 — <https://github.com/pdeljanov/Symphonia/blob/main/LICENSE> | Direct dependency | Rust crate (linked) | MPL is file-level copyleft: modified MPL-covered files must remain available under MPL; keep license notices; no GPL/AGPL obligation. |
| `rubato` | MIT OR Apache-2.0 — <https://github.com/HEnquist/rubato/blob/master/LICENSE.txt> | Direct dependency | Rust crate (linked) | Choose MIT or Apache-2.0 at distribution; retain corresponding notice. |
| `midly` | Unlicense — <https://github.com/kovaxis/midly/blob/master/LICENSE> | Direct dependency | Rust crate (linked) | Public-domain dedication; record in inventory. Pin version (last release 2023-01, stale). |
| `encoding_rs` | (Apache-2.0 OR MIT) AND BSD-3-Clause — <https://github.com/hsivonen/encoding_rs/blob/main/COPYRIGHT> | Direct dependency | Rust crate (linked) | Retain MIT or Apache-2.0 notice plus the BSD-3-Clause notice for WHATWG data. |
| `flate2` 1.1.11 (with its default backend `miniz_oxide` 0.8.9 and `adler2` 2.0.1) | MIT OR Apache-2.0 — <https://github.com/rust-lang/flate2/blob/main/LICENSE-MIT>; `miniz_oxide` MIT OR Zlib OR Apache-2.0; `adler2` 0BSD OR MIT OR Apache-2.0 (license fields read from the crates.io package metadata 2026-12-10) | Direct dependency | Rust crate (linked into the desktop binary; also a dev-dependency of `kuma-desktop` for `.emk` test fixtures) | Choose MIT or Apache-2.0 at distribution and retain notices. Used only to inflate the zlib streams inside `.emk` containers (docs/adr/0007-emk-support.md). |
| `rustysynth` | MIT — <https://github.com/sinshu/rustysynth/blob/main/LICENSE.txt> | Direct dependency (primary SF2 renderer) | Rust crate (linked) | Keep MIT notice. SF2-only (no SF3); KUMA owns lyric/meta parsing. SoundFont files are separately licensed assets. |
| `ebur128` | MIT — <https://github.com/sdroege/ebur128/blob/main/LICENSE> | Direct dependency (0.1.11, `apps/desktop/src-tauri`, added 2026-12-10 for G3 loudness) | Rust crate (linked) | Keep MIT notice. Measurement only (not limiter; the master limiter is KUMA's own code in `crates/kuma-audio/src/limiter.rs`). Pulls in `bitflags` 1.3.2, `dasp_frame`/`dasp_sample` 0.11, `smallvec` 1.x, all MIT OR Apache-2.0. |
| `memchr` 2.8.3 | Unlicense OR MIT — <https://github.com/BurntSushi/memchr/blob/master/COPYING> | Direct dependency (`apps/desktop/src-tauri`, added 2026-12-12 for G4 lyric search; already in the tree through other crates) | Rust crate (linked) | Choose MIT at distribution and keep its notice. Used only for `memmem` substring search over the lyrics index. |
| `rtrb` | MIT OR Apache-2.0 — <https://github.com/mgeier/rtrb/blob/main/LICENSE-APACHE> / <https://github.com/mgeier/rtrb/blob/main/LICENSE-MIT> | Direct dependency | Rust crate (linked) | Choose MIT or Apache-2.0; retain notice. SPSC fixed-capacity queue; preallocate. |
| `assert_no_alloc` | BSD-1-Clause — <https://github.com/Windfisch/rust-assert-no-alloc/blob/master/LICENSE> | Direct dependency (test/debug only) | Rust crate / global allocator wrapper in test-debug builds | Keep BSD-1-Clause notice/disclaimer. Do not ship as active release allocator unless intentionally configured; cannot coexist with another global allocator. |
| `local-ip-address` | MIT OR Apache-2.0 — <https://github.com/LeoBorai/local-ip-address/blob/main/LICENSE-APACHE> / <https://github.com/LeoBorai/local-ip-address/blob/main/LICENSE-MIT> | Direct dependency | Rust crate (linked) | Choose MIT or Apache-2.0; retain notice. |
| FluidSynth (`fluidsynth`) | LGPL-2.1-or-later — <https://github.com/FluidSynth/fluidsynth/blob/master/LICENSE> | Direct dependency (fallback only, **dynamic FFI only**) | **Dynamic linking only** to separately packaged/replaceable shared library (`.so`/`.dll`/`.dylib`) via Rust FFI adapter. **No static linking, no source copy.** | Must satisfy LGPL-2.1 dynamic-link conditions: keep LGPL copyright/license/notice; provide LGPL copy; allow user to replace/relink compatible FluidSynth library; distribute any FluidSynth modifications under LGPL. KUMA host remains under its own license when using compatible dynamic interface. Use only when SF3/compatibility requires fallback. |
| Signalsmith Stretch | MIT — <https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/LICENSE.txt> | Authorized code reuse / Direct dependency (after explicit approval + pin) | Native C++ source/binary integrated via narrow Rust FFI (preferred) or pinned vendored upstream source; **not** the watch_together browser vendor blob. | Before any vendoring/integration: get explicit project approval, pin exact upstream commit/tag, retain MIT copyright/permission notice in every copied file, record entry/update in this file, and pass Phase 0 build/perf measurement on macOS ARM64 + Windows x64. |
| `signalsmith-stretch` 1.3.2 (npm, JS/WASM build) | MIT — <https://signalsmith-audio.co.uk/code/stretch.git> | Vendored, approved by user 2026-12-08 | `apps/desktop/src-tauri/vendor/signalsmith-stretch.js`, injected only into the YouTube embed frame | Notice kept in the file header; code below the header is unmodified. |
| Stage background `apps/desktop/ui/src/assets/stage-bg.jpg` | Generated for this project with Codex image generation, 2026-12-10, at the user's request; no third-party artwork, text, logos or characters in the prompt | Original project asset | Bundled into the UI build by Vite (78 KB JPEG) | Prompt asked for the KUMA palette only and an original bear-ear silhouette. Regenerate rather than edit if the theme changes. |

## Reference only, no code copied

| Project | License (upstream) | Classification | Why reference only / no code copied |
|---|---|---|---|
| watch_together (`ptsuriya/watch_together`) — **update 2026-12-08:** its owner (the KUMA user) authorized copying its files into KUMA; the original repo stays read-only (AGENTS.md guardrail 1) |  |  |  |
| watch_together (`ptsuriya/watch_together`) | No repository license established for app code (checked 2026-12-05; no root LICENSE/COPYING/NOTICE) | Architecture reference (patterns) | No license grant for copying app code; reimplement patterns (session/reconnect/RLS/QR/oEmbed) against KUMA's durable sync model. Upstream vendored third-party notices do not authorize copying the app itself. |
| SysKaraoke (`ThePost10913/syskaraoke-free`) | Freeware distribution terms — <https://github.com/ThePost10913/syskaraoke-free/blob/main/LICENSE.txt> | UI/UX reference only | Terms prohibit modification, reverse engineering, and use of any part in another program. Public docs/screenshots only; no binaries, assets, code, or protocol reuse. |
| Karaoke Mugen (`karaokemugen/karaokemugen-app`) | MIT — <https://gitlab.com/karaokemugen/code/karaokemugen-app/-/blob/master/LICENSE.md> | Architecture reference | MIT allows reuse in principle, but no code was copied in R02 and stack (Electron/Node/mpv/Postgres) is incompatible with KUMA MVP. Any future excerpt would need file-level provenance, MIT notice retention, dependency review, and approval. |
| UltraStar Deluxe (USDX) | GPL-2.0 — <https://github.com/UltraStar-Deluxe/USDX/blob/master/LICENSE> | Algorithm reference | GPL copyleft is incompatible with copying/linking into KUMA's intended non-GPL product. Use only as algorithm/format behavior reference; implement independently (separate UltraStar format spec is MIT but must keep its own notice if used). |
| Performous | GPL-2.0-or-later (per `LICENSE.md`; per-file exceptions possible) — <https://github.com/performous/performous/blob/master/LICENSE.md> | Algorithm / Architecture reference | GPL copyleft; mixed per-file license notes require audit before any reuse. No copy/link/port. |
| Mixxx | GPL-2.0-or-later — <https://github.com/mixxxdj/mixxx/blob/main/LICENSE> | Architecture / Algorithm reference | GPL copyleft forbids copying/linking/translating engine code into KUMA without separate permission. Use only as design reference (dual-deck, worker prep, sync/transition planning). |
| SpessaSynth | Apache-2.0 — <https://github.com/spessasus/SpessaSynth/blob/master/LICENSE> | UI/UX reference only | No code selected; web/Node/WebAudio app is not KUMA native engine. Any future split-library reuse would need separate version/license audit. |
| JUCE | AGPL-3.0-or-later OR commercial EULA — <https://github.com/juce-framework/JUCE/blob/master/LICENSE.md> | Architecture reference only | AGPL path conflicts with closed-source/proprietary distribution of combined host; commercial path requires explicit user procurement/approval. Default: no dependency, no code copied. |
| Essentia | AGPL-3.0-or-later — <https://github.com/MTG/essentia/blob/master/COPYING.txt> | Algorithm reference only | AGPL conflicts with KUMA guardrail (no GPL/AGPL copied/linked). No linking, vendoring, service embedding, or code copying. |
| aubio | GPL-3.0-or-later — <https://github.com/aubio/aubio/blob/master/COPYING> | Algorithm reference only | GPL conflicts with guardrail. No copy/link. Silence detection is not singer VAD. |
| basic-pitch (`spotify/basic-pitch`) | Apache-2.0 — <https://github.com/spotify/basic-pitch/blob/main/LICENSE> | Algorithm reference / optional offline model asset | Not selected as MVP dependency. If ever used, run offline only, no model weights committed, no realtime callback inference, no media upload. |
| vocal-remover (`tsurumeso/vocal-remover`) | MIT — <https://github.com/tsurumeso/vocal-remover/blob/main/LICENSE> | Architecture reference / not recommended for MVP | Heavy/offline Python+PyTorch separation workflow; not needed for MVP scoring/timing. No model weights committed. |
| demucs (`facebookresearch/demucs`) | MIT — <https://github.com/facebookresearch/demucs/blob/main/LICENSE> | Architecture reference / not recommended for MVP | Upstream unmaintained/heavy/offline; evaluate maintained fork and model-weight terms before any future use. Not MVP. |
| CREPE (`marl/crepe`) | MIT — <https://github.com/marl/crepe/blob/master/LICENSE> | Algorithm reference / optional offline model asset | Dated Python/TF stack; optional offline benchmark only. No realtime callback inference, no model weights committed. |
| Tauri / wry / WebView platform behavior (research subject) | N/A (platform/runtime behavior) | Architecture / implementation reference | R09 uses Tauri/wry source/docs/issues as evidence for A08 spike; no code copied by this research. |

## SysKaraoke and YouTube policy

### SysKaraoke

- Treat SysKaraoke as **functional/UI reference only**.
- No decompiling, reverse engineering, binary inspection beyond public docs, or reuse of its code/assets/protocols.
- Do not bundle, launch, or depend on SysKaraoke in KUMA.
- KUMA must independently implement any similar UX (queue, QR request, key/tempo controls, second screen) under its own license/architecture/tests.

### YouTube

- Use **official YouTube IFrame API** only.
- No ad skipping/blocking, no playback restriction bypass, no source extraction/scraping around embed restrictions.
- No gapless/seamless/sample-accurate claims for network/YouTube media. YouTube adapter capability is `sampleAccurate: false`, `mixable: false`, `beatSync: false`; transitions are best-effort volume ramps and UI must show accurate status.
- Respect YouTube/third-party terms and platform behavior differences across Tauri webviews (A08 spike required).

## AI vocal removal (copied 2026-12-08 from the owner's watch_together)

Shipped inside the app bundle, never committed: `apps/desktop/copy-ai-assets.mjs` places them before a build.

| Component | License | Notes |
|---|---|---|
| ONNX Runtime Web 1.30.0 | MIT, Copyright (c) Microsoft Corporation | runs the model on WebGPU, unmodified |
| tsurumeso/vocal-remover v4.0.0 (network and weights, converted to ONNX) | MIT, Copyright (c) 2019 tsurumeso | `vocal-remover-v4.onnx` |

`ui/public/ai/{worker,stream}.js` and the worklet in `src-tauri/youtube-embed.js` are the owner's own code.

## Distribution checklist (when adding a dependency)

1. Confirm upstream license from the source repository license file and pin version/commit.
2. Record component, license, linking mode, and obligations in this file.
3. Keep required notices (`LICENSE`, `NOTICE`, copyright headers) in distributions.
4. For MPL-2.0, publish modifications to MPL-covered files.
5. For LGPL dynamic fallback (FluidSynth only): ship as separate replaceable shared library; no static link; include LGPL text and replacement instructions.
6. For any GPL/AGPL component: **do not add/link/copy** without explicit user approval and a documented licensing decision.
7. Do not commit media, SoundFonts, model weights, or secrets.
