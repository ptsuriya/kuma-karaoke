# R01 — watch_together reuse inventory

## Upstream URL + commit/tag + date

- Upstream: <https://github.com/ptsuriya/watch_together>.
- Inspected local read-only checkout: branch `main`, commit
  `e201b37cf43434b845b6395c54a6cfbdd67c177e`.
- Research date: 2026-12-05. No command was run that writes, builds, installs,
  or otherwise changes that checkout.
- Source links below are pinned to that commit where they refer to the
  reference application. The extension is the repository's
  [`extension/`](https://github.com/ptsuriya/watch_together/tree/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension).

## Relevant features/files

| Candidate and observed path | What it does | Reusable library, module, or algorithm | Recommendation | Classification |
| --- | --- | --- | --- | --- |
| Realtime reconnect: [`lib/room-realtime.ts`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/lib/room-realtime.ts#L29-L235) | Joins a private `room:<code>` channel; serializes leaves; uses stale-attempt guards; retries exponentially after a 10 s Realtime recovery grace, capped at 15 s; resumes after `online`/visibility with a heartbeat. | Cancellation-aware reconnect state machine, exponential backoff, rejoin resync hook. | **Reimplement** in `packages/sync-client`, adding jitter, durable cursor catch-up, ack and idempotency. Do not copy app code. | Architecture reference |
| Anonymous browser session: [`lib/supabase.ts`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/lib/supabase.ts#L12-L46) | Creates one browser Supabase client with persisted/refreshing auth and Realtime worker support. `ensureSession` shares an in-flight `getSession`/anonymous-sign-in request and does not replace an errored offline identity. | `@supabase/supabase-js` anonymous auth; single-flight session establishment. | **Reimplement** the small wrapper; use the upstream package, not this file. | Direct dependency |
| Private-room RLS: [`supabase/migrations/20260909110000_room_realtime.sql`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/supabase/migrations/20260909110000_room_realtime.sql#L1-L56) | Defines `rooms`/`room_members`, enables RLS, limits a member to its own membership, and permits `realtime.messages` broadcast/presence only when the authenticated user belongs to the topic room. | Membership-gated RLS for private Realtime topics. | **Reimplement** only the authorization idea in KUMA's `karaoke` schema; write policies for persistent session/request/event tables and RPCs. | Architecture reference |
| QR display/scan: [`app/components/qr-scanner.tsx`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/app/components/qr-scanner.tsx#L15-L98), plus `qrcode.react` use in [`room-panels.tsx`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/app/components/room-panels.tsx#L546-L551) | Prefers native `BarcodeDetector`; lazily imports `jsqr` otherwise, scans half-resolution canvas frames every 220 ms, and stops camera tracks on cleanup. `qrcode.react` renders the invite SVG; it is not the scanner. | `qrcode.react` `^4.2.0`; `jsqr` `^1.4.0` (both versions observed in [`package.json`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/package.json#L10-L23)). | **Direct dependency** for the two libraries if the SPA needs QR; **reimplement** the lifecycle/accessibility wrapper. | Direct dependency |
| YouTube URL/oEmbed check: [`lib/youtube.ts`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/lib/youtube.ts#L3-L77) and its backing [`app/api/video/route.ts`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/app/api/video/route.ts#L5-L37) | Parses pasted YouTube IDs and calls a server endpoint. The endpoint calls YouTube oEmbed with a 4 s timeout, caches successful classifications, maps 401/403 to non-embeddable and 400/404 to missing, and treats other failure as unknown/playable. | Input validation and fail-open metadata lookup; official YouTube oEmbed endpoint. | **Reimplement** a small Vercel function with unit tests. It is a preflight hint, never permission to bypass YouTube restrictions. | Architecture reference |
| Karaoke extension bridge: [`lib/karaoke-key.ts`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/lib/karaoke-key.ts#L5-L147) | Defines a strict `youtube-nocookie.com` `postMessage` origin/source contract, helper version detection, browser support checks, and status/AI-delay reporting. | Origin-checked iframe messaging and extension capability probing. | **Skip** for KUMA MVP; if a future approved extension is needed, **reimplement** the security boundary and design it independently. | Not recommended |
| YouTube two-deck fade: [`app/components/youtube-player.tsx`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/app/components/youtube-player.tsx#L102-L104) and [fade section](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/app/components/youtube-player.tsx#L235-L296) | Creates a second IFrame player when permitted, starts the incoming player muted, linearly ramps two IFrame volumes every 100 ms, retries autoplay, pauses/restores the outgoing player, and asks host state to advance when within the crossfade window. It disables this on iOS/iPadOS in [`lib/youtube.ts`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/lib/youtube.ts#L82-L90). | Two-deck orchestration and best-effort volume-ramp fallback for network media. | **Reimplement** only as a YouTube adapter fallback. Do not call it gapless or sample-accurate; KUMA's native audio mixer owns real transitions. | UI-UX reference only |
| Vendored Signalsmith Stretch: [`extension/vendor/signalsmith-stretch.js`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/vendor/signalsmith-stretch.js) | WebAssembly/AudioWorklet wrapper used by the extension for pitch shifting. | Signalsmith Stretch pitch/time algorithm. | **Copy only from the maintained upstream** after Phase-0 approval, retaining notices and recording it in `docs/LICENSES.md`; prefer the C++ upstream through a narrow Rust FFI boundary, not this generated browser vendor file. | Authorized code reuse |
| Vocal-remover ONNX and streamed worklet: [`extension/ai/worker.js`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/ai/worker.js#L1-L143), [`worklet.js`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/ai/worklet.js#L1-L123), [`stream.js`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/ai/stream.js#L1-L235), and `ai/vocal-remover-v4.onnx` | Runs a WebGPU ONNX mask model in a worker; transfers fixed stereo chunks between worklet and worker; uses 44.1 kHz STFT (2048 FFT, 1024 hop), 64-frame context and eight-frame look-ahead; rings/fades dry audio when a result misses deadline. The worker probes GPU speed and discards work when backlog exceeds two chunks. | Streaming STFT + overlap-add, look-ahead, bounded-backlog and dry-fallback concepts; ONNX Runtime Web `1.30.0`. | **Skip model and vendor assets. Reimplement only the algorithmic lessons** in a later, separately approved spike: preallocate/lock-free handoff off the audio callback. | Not recommended |

## Reusable libs/modules/algorithms

1. **Adopt as dependencies:** Supabase JS, `qrcode.react`, and `jsqr` are
   small browser-facing dependencies compatible with the planned Vite SPAs.
   Use current, independently reviewed versions rather than mirroring this
   application's lockfile.
2. **Reimplement as KUMA code:** session single-flight logic, reconnect
   behavior, topic-membership RLS, QR scanner lifecycle, YouTube input/oEmbed
   preflight, and the two-deck YouTube capability/status UX. The reference
   repository contains no root license file in the inspected checkout, so its
   first-party application code is not an authorized copy source.
3. **Potential approved upstream reuse:** Signalsmith Stretch is the useful
   pitch/time candidate. Take it only from
   [upstream](https://github.com/Signalsmith-Audio/signalsmith-stretch), retain
   its notice, and satisfy the repository's separate licensing approval gate.
4. **Algorithm references only:** the AI pipeline's STFT/overlap-add,
   look-ahead, GPU benchmark and bounded-backlog fallback are informative, but
   the KUMA guardrails prohibit committed model weights and forbid allocation,
   I/O, locking or logging on its audio callback. In particular, this worklet
   allocates replacement arrays when a chunk fills, so it cannot be imported
   into KUMA's real-time path unchanged.

## License

Every license statement below names both the local evidence used and the
upstream license file. Versions are observations, not a request to install
anything.

| Item | License and evidence | Reuse consequence |
| --- | --- | --- |
| Reference app files (`lib/*`, components, migration, `extension/ai/*`) | **No license established for copying.** The inspected checkout contains no root `LICENSE`, `COPYING`, or `NOTICE`; its [`package.json`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/package.json#L1-L30) has no `license` field. | Do not copy first-party source; reimplement behavior or use an independently licensed upstream library. |
| `@supabase/supabase-js` | **MIT.** The reference declares `^2.116.0` in its [package manifest](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/package.json#L10-L23); the matching official [v2.116.0 LICENSE](https://github.com/supabase/supabase-js/blob/v2.116.0/LICENSE) is MIT. | Allowed direct dependency; retain required MIT notice when redistributing source/substantial portions. |
| `qrcode.react` | **ISC.** The reference declares `^4.2.0` in its [package manifest](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/package.json#L10-L23); official [v4.2.0 LICENSE](https://github.com/zpao/qrcode.react/blob/v4.2.0/LICENSE) is ISC. | Allowed direct dependency. |
| `jsqr` | **Apache-2.0.** The reference declares `^1.4.0` in its [package manifest](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/package.json#L10-L23); official upstream [LICENSE](https://github.com/cozmo/jsQR/blob/master/LICENSE) is Apache-2.0. | Allowed direct dependency; preserve required notices and Apache-2.0 terms. |
| Signalsmith Stretch | **MIT.** The reference's [third-party notice](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/THIRD-PARTY-NOTICES.txt#L3-L5) identifies its vendored file and MIT license; upstream [LICENSE.txt](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/LICENSE.txt) confirms MIT. | Authorized only when copied from upstream with copyright/license notice retained and recorded before vendoring. |
| ONNX Runtime Web 1.30.0 | **MIT.** The reference's [notice](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/THIRD-PARTY-NOTICES.txt#L7-L9) identifies version `1.30.0` and MIT; official [ONNX Runtime LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) is MIT. | Do not add now; only reconsider in an approved, isolated future AI spike. |
| tsurumeso vocal-remover v4 ONNX/model weights | **MIT according to the reference notice.** Its [notice](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/extension/THIRD-PARTY-NOTICES.txt#L11-L14) explicitly covers v4.0.0 network and trained weights; upstream [LICENSE](https://github.com/tsurumeso/vocal-remover/blob/main/LICENSE) is MIT. | Still **do not copy or commit** the model/weights: KUMA guardrails prohibit model weights, and this is outside the MVP. |
| YouTube IFrame/oEmbed APIs | Not a copied library. The app loads the official IFrame API and calls oEmbed; no package license is asserted. | Use only official APIs and follow platform behavior; never bypass ads, restrictions, or embed controls. |

## Maintenance status

The evidence is a local snapshot at the commit above, not a maintenance
endorsement. The snapshot uses Next `^16.3.4`, React `^19.2.8`, Supabase JS
`^2.116.0`, `qrcode.react` `^4.2.0`, and `jsqr` `^1.4.0` in
[`package.json`](https://github.com/ptsuriya/watch_together/blob/e201b37cf43434b845b6395c54a6cfbdd67c177e/package.json#L10-L30).
Supabase JS and qrcode.react have corresponding tagged upstream releases; the
project must nevertheless select and security-review its own versions. The
browser extension, generated Signalsmith wrapper and converted ONNX file are
not KUMA maintenance targets.

## macOS ARM64 + Windows x64 compatibility

- Supabase JS, `qrcode.react`, `jsqr`, native `BarcodeDetector`, and the
  oEmbed function run in a supported browser/webview on both platforms; camera
  availability and `BarcodeDetector` support still require the `jsqr`
  fallback.
- The reference extension is Chromium-extension specific and is not a Tauri
  desktop dependency. Its WebGPU path also depends on browser/GPU support;
  that is not evidence of Tauri WKWebView/WebView2 compatibility.
- Signalsmith Stretch is suitable for separate macOS ARM64 and Windows x64
  native builds behind Rust FFI, subject to a Phase-0 build/performance spike.
  Do not use its browser vendor blob as the desktop implementation.

## Runtime deps

- Remote/web ordering: Supabase project, Postgres/RLS, Supabase Auth anonymous
  sign-in, and Realtime. Realtime is a push mechanism, not KUMA's durable log.
- QR: browser camera permission, `getUserMedia`, `BarcodeDetector` when
  available, otherwise `jsqr`; `qrcode.react` for QR rendering.
- YouTube: official IFrame API, network/media availability, autoplay policy,
  and server-side oEmbed network access.
- Signalsmith candidate: C++/Rust FFI build integration and preallocated
  audio-worker preparation.
- AI reference only: Chromium extension privileges, Web Audio worklet,
  WebGPU, ONNX Runtime Web and a downloaded ONNX model. These are intentionally
  not KUMA runtime dependencies.

## Latency/perf notes

- The reconnect logic is UI/network latency management, not durable delivery.
  Its retry ceiling is 15 s and it calls an in-memory resync callback after
  join; KUMA must fetch committed events since its persisted cursor.
- The QR fallback downsamples to half-width/height and polls at 220 ms, a
  reasonable mobile camera budget that KUMA can measure in its own UI.
- The YouTube fade is a 100 ms **linear** volume ramp via two network IFrame
  players. It cannot guarantee overlap, timing, common clock, equal-power
  gain, or reliable autoplay. The reference itself disables crossfade on iOS.
- The AI worker uses 8/16-hop chunks, probes WebGPU before enabling, and drops
  late work to dry audio. Its 64-frame/8-look-ahead configuration adds inherent
  delay; its model path is unsuitable for the no-allocation KUMA audio callback
  and prohibited from the repository as weights.
- Signalsmith belongs behind KUMA's worker/preparation boundary. No empirical
  macOS/Windows measurements were run for this ticket.

## Integration complexity

| Area | Complexity | Reason |
| --- | --- | --- |
| Supabase anonymous session + QR packages | Low | Standard browser dependencies and narrow wrappers. |
| Reconnect/RLS adapted to KUMA | Medium | Requires protocol envelopes, RLS/RPC tests and durable catch-up rather than a channel callback. |
| YouTube oEmbed + best-effort two decks | Medium | Needs server validation, autoplay/error states and explicit capability/status reporting. |
| Signalsmith native integration | Medium-high | Requires Rust/C++ FFI, license records, worker preparation and real hardware measurement. |
| Extension pitch/vocal-removal pipeline | High / deferred | Separate browser extension, YouTube policy constraints, WebGPU variability, model governance and audio real-time safety. |

## Known limitations

### Why the live-only broadcast room model does not meet KUMA requirements

The reference hook sends `channel.send({ type: "broadcast" ... })` and
subscribes to broadcast/presence callbacks; its migration permits these two
`realtime.messages` extensions but creates only `rooms` and `room_members`.
There is no durable event/inbox/outbox/request table in the inspected design.
Consequently a disconnected client cannot replay an event it missed, and a
host page remains the live authority.

That conflicts directly with
[Architecture Amendment §3](../ARCHITECTURE_AMENDMENT.md): KUMA requires
persistent event delivery, command acknowledgements, duplicate prevention,
queue versioning, idempotent processing, stale-command rejection and
pending-request recovery. Supabase Realtime broadcast may remain a low-latency
push hint, but it cannot be the source of truth.

KUMA therefore needs persistent Postgres `song_requests` and `session_events`
with per-session sequence/cursor, `UNIQUE(session_id, idempotency_key)`, queue
versions, transactionally validated RPC commands, a local SQLite outbox/cursor,
and `fetch_events_since` after every reconnect. These choices also preserve
the amendment's rule that remote failure must not interrupt local playback.

Other limits: anonymous identities are browser-local; membership discovery is
not a song-order authorization model; QR scanners need camera permissions;
oEmbed failure is not proof a video can play; and neither YouTube IFrame
crossfades nor WebGPU model processing supply sample-accurate audio behavior.

## Recommended integration strategy

1. In S01/S03, use current `@supabase/supabase-js` with an independently
   implemented anonymous-session wrapper and membership-gated Realtime policy.
   Store/validate all queue mutations in durable KUMA tables/RPCs; use
   Realtime only to prompt `fetch_events_since(lastSeq)`.
2. In D07/user panel work, adopt `qrcode.react` + `jsqr` under the licenses
   recorded above; implement camera lifecycle/fallback behavior in KUMA code.
3. In S02, reimplement the YouTube parser/oEmbed preflight with an explicit
   unknown state and official IFrame API only. Expose YouTube as
   `sampleAccurate: false`, `mixable: false`, `beatSync: false`.
4. Keep the IFrame two-deck design as a UX fallback only. The native Rust
   mixer owns equal-power, protected-vocal transitions for local media.
5. Evaluate Signalsmith Stretch in R07/A-series from upstream under its MIT
   terms and an approval gate. Defer/skip the extension, ONNX Runtime Web and
   vocal-remover model; never add model weights to this repository.

## Classification

| Classification | Candidates |
| --- | --- |
| Direct dependency | `@supabase/supabase-js`; `qrcode.react`; `jsqr`. |
| Authorized code reuse | Signalsmith Stretch from its maintained upstream only, with retained MIT notice and approval. |
| Algorithm reference | Reconnect/backoff, single-flight anonymous session, RLS membership gate, QR lifecycle, oEmbed preflight, and the AI STFT/backlog/dry-fallback concepts. |
| Architecture reference | Realtime topic membership and KUMA's replacement durable-sync design; YouTube adapter capability boundaries. |
| UI-UX reference only | Two-deck YouTube status/autoplay/crossfade affordances. |
| Not recommended | Copying any unlicensed first-party `watch_together` code; KUMA Karaoke Key extension; `vocal-remover-v4.onnx`, model weights, ONNX WebGPU extension pipeline. |
