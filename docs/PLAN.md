> **2026-12-05 update:** the remote-server decision below (Supabase+Vercel
> only) is superseded for the real deployment target. See
> [docs/adr/0001-stack.md](adr/0001-stack.md#update-2026-12-05--split-remote-server-public-relay-supabase--backend-laravel-on-mhee-dev)
> and [docs/adr/0005-supabase-isolation.md](adr/0005-supabase-isolation.md#update-2026-12-05--isolation-now-also-covers-mhee-devrbruacth-and-the-public-relay-split):
> the remote server is now split into a **Supabase Public Relay**
> (write-only song-request intake, publicly reachable, no queue/session
> data exposed) and a **Laravel + Reverb backend self-hosted on the
> user's own `mhee-dev.rbru.ac.th`** (session/queue/judge/admin — full
> features, LAN-only, reachable outside the LAN only via a Cloudflare
> Tunnel the user opens for the event). Track S tickets below are being
> rewritten to match; treat the original all-Supabase S01-S03 as
> historical context for the Public Relay's schema only.

> **2026-12-05 update - event scope cut:** confirmed with the user. Event
> is **2026-12-25**. Only two media sources are actually used:
> **MIDI karaoke files** (Extreme Karaoke-style: `.mid` + a lyric/timing
> file, format TBD pending a sample) and **YouTube** (via the official
> IFrame API). `local_audio` and `local_video` stay in the protocol enum
> for forward-compat but get **no adapter, no DSP, no transition logic**
> this event. Cut from scope entirely unless the user asks otherwise:
> - Signalsmith Stretch (pitch/tempo DSP) - MIDI pitch/tempo need no DSP,
>   just transposing note-on/off events (skip channel 10 / index 9, the
>   drum channel) and scaling tempo meta-events; YouTube has no pitch
>   control via the official IFrame API at all - disable pitch adjust in
>   the UI for `mediaSource: "youtube"` and reject non-zero `pitchAdj` for
>   it server-side (Laravel `SubmitSongRequestRequest`).
> - Essentia, AI stem separation (demucs/vocal-remover), pitch
>   detection (basic-pitch/crepe/aubio) - no local_audio/video pipeline
>   to feed them.
> - DJ BeatMix, Smooth Mix (beat-sync), Live Band Transition, Ambient
>   Bridge transition modes - only Gapless/SmartNonstop apply to
>   MIDI<->MIDI; MIDI<->YouTube is a volume-ramp handoff via the IFrame
>   API's `setVolume`, with accurate (not gapless) status shown per
>   amendment section on honesty about network-media guarantees.
> - Judge/scoring UI and logic, unless the user asks for it before the
>   event.
> Promoted to the critical path (no longer "before the event, do it
> later"): Laravel's `PATCH .../requests/{id}` must stop trusting an
> unauthenticated `actor` body field - issue a host/admin token at
> session creation and check it in middleware, since a body field must
> never grant authority. Also: outside guests need a song catalog to
> pick from, and the Public Relay is write-only by design - ship the
> catalog as static JSON alongside the Vercel relay page (metadata only,
> per guardrail 3).

# KUMA Karaoke Studio: Implementation Plan (Phase 0 and the start of Phase 1)

Repo: `kuma-karaoke` (GitHub: `ptsuriya/kuma-karaoke`). It currently holds
only `.gitattributes`, the initial commit, and docs.

This plan is meant to be fed to the `dispatch-workers` skill. Each ticket
names the paths it may touch and an acceptance check that is a command, or
a file that must exist with stated contents.

## 0. What the reference repo (watch_together) actually uses

Read-only inspection of `/Volumes/DriveG/dev/workspace/github/watch_together`;
nothing there was changed.

**Stack**
- Next.js `^16.3.4`, React `19.2`, TypeScript `^6.0.3`, deployed on Vercel.
- Supabase (`@supabase/supabase-js ^2.116`):
  - anonymous sign-in (`lib/supabase.ts`, `ensureSession`);
  - Realtime **broadcast/presence on private channels**, gated by RLS on
    `realtime.messages` through a `room_members` table
    (`supabase/migrations/20260909110000_room_realtime.sql`).
- No custom server.
- QR: `qrcode.react` to show a code and `jsqr`/`BarcodeDetector` to scan
  one (`app/components/qr-scanner.tsx`).
- YouTube oEmbed embeddability check: `lib/youtube.ts`, `app/api/video`.
- Reconnect/recovery logic: `lib/room-realtime.ts`.
- The `extension/` vendors Signalsmith Stretch (MIT) and tsurumeso's
  vocal-remover v4 ONNX model (MIT), run with ONNX Runtime Web. Notices in
  `extension/THIRD-PARTY-NOTICES.txt`.

**Why the room model cannot be reused as-is**
- Room state is live-only and the host page is authoritative. Broadcast
  messages are not persisted.
- That fails the amendment's hard requirements: persistent event delivery,
  idempotency, queue versioning, pending-request recovery.
- What we reuse is the **infrastructure and patterns**: Vercel hosting,
  Supabase anonymous auth, private-channel RLS, the QR libraries, the
  oEmbed check.
- The request/queue model must be new and **persistent Postgres tables**.

## 1. Stack decision

### Remote Server: Supabase (Postgres + Realtime + Auth) + Vercel

- **Durable log.** `song_requests` and `session_events` tables. Every event
  gets a monotonically increasing `seq` per session.
- **Idempotency.** `UNIQUE(session_id, idempotency_key)`.
- **Commands.** State transitions and host commands go through
  `SECURITY DEFINER` RPCs that check the legal transition, who may make it
  (remote or host), and `expected_queue_version`. Stale commands are
  rejected with a typed error.
- **"WebSocket sync"** = Supabase Realtime (`postgres_changes`/broadcast)
  used only as a push hint. After every reconnect, clients catch up with
  `fetch_events_since(session_id, last_seq)`. Broadcast alone drops
  events, so it is never the source of truth.
- Workers must **not** write a socket.io/ws server — Vercel can't host
  long-lived sockets, and Supabase Realtime is the socket.
- **Isolation (guardrail):** default is a **separate Supabase project and
  separate Vercel project**, with all objects inside a `karaoke` schema.
  Putting that schema inside watch_together's existing Supabase project
  needs explicit user sign-off. Workers write migrations and run them only
  against the local Supabase CLI stack.
- Desktop connection is outbound only (HTTPS + WSS to Supabase). No port
  forwarding needed.

### Desktop Host: Tauri 2 + Rust

- **Audio engine** (in-process Rust):
  - `cpal` for output (CoreAudio/WASAPI); `symphonia` decode + `rubato`
    resample; `midly` MIDI parsing; `rustysynth` (MIT) SoundFont
    rendering, fallback FluidSynth (LGPL-2.1) via dynamic FFI; Signalsmith
    Stretch (MIT, C++) via FFI for pitch/tempo; `ebur128` for loudness;
    `rtrb`/triple buffer for lock-free handoff; `assert_no_alloc` in tests
    to prove the audio callback never allocates.
- **Local state.** SQLite (`rusqlite`, bundled): authoritative local
  queue, accepted requests, outbox, presets, history.
- **LAN server.** Embedded `axum` HTTP/WebSocket server for direct
  low-latency Admin Panel control and the local-fallback User Panel.
- **Why not JUCE.** AGPLv3 or paid commercial — architecture reference
  only unless the user buys a license.
- **Why not Electron + native addon.** Heavier, adds a second runtime
  boundary around the audio thread.
- **Known Tauri risks (each a Phase 0 spike):** WKWebView/WebView2 differ
  for local video and the YouTube IFrame; `tauri://` origin may break
  embeds.
- **Sync placement (ADR-0003).** No mature Rust Supabase Realtime client,
  so: the **sync transport runs as TypeScript (supabase-js) in the host's
  main webview** (`packages/sync-client`), bridged to Rust via Tauri IPC;
  the **durable queue, outbox, and last-seen `seq` cursor live in
  Rust/SQLite**, so a webview reload loses nothing. Fallback if the spike
  fails: speak PostgREST + the Phoenix Realtime protocol directly from
  Rust (`reqwest` + `tokio-tungstenite`).
- **YouTube adapter capabilities:** `sampleAccurate: false`,
  `mixable: false`, `beatSync: false`. Transitions are volume ramps via
  the IFrame API; status shown as "best effort".

### UI surfaces: React + Vite SPAs, each with a transport interface

- **TV Display.** Host Tauri webview window (`apps/desktop/ui`), Tauri
  IPC.
- **User Panel.** `apps/user-panel`, a `Transport` interface with
  `RemoteTransport` (supabase-js, mobile data) and `LanTransport`
  (WebSocket to the host's axum server). Same build deployed to Vercel and
  embedded in the host, served at `http://<lan-ip>:<port>/`. Not Next.js —
  the LAN fallback requires a plain static SPA.
- **Admin Panel.** `apps/admin-panel`: mixer/seamless controls LAN-only;
  queue/session admin over either transport.
- **Hosting.** `apps/remote-web` is the Vercel project: the two SPAs, the
  `/j/:code` QR landing rewrite, and 1-2 Vercel functions (YouTube oEmbed
  lookup). Plain Vite + `vercel.json` is enough; Next.js optional later —
  if added, read `node_modules/next/dist/docs` first.

### Tooling
- pnpm workspaces + vitest (TypeScript side); Cargo workspace (Rust side).
- GitHub Actions matrix: `macos-14` (ARM64) and `windows-latest` (x64).

## 2. Repo layout

```
kuma-karaoke/
  AGENTS.md / CLAUDE.md            guardrails (section 5) and conventions
  package.json  pnpm-workspace.yaml  tsconfig.base.json
  Cargo.toml                       workspace
  apps/
    desktop/                       Tauri 2 app
      src-tauri/                   Rust shell: windows, IPC commands, wires crates
      ui/                          Vite+React: TV Display window + host control shell + sync bridge
    user-panel/                    Vite SPA (remote + LAN transports)
    admin-panel/                   Vite SPA (LAN mixer + queue over either transport)
    remote-web/                    Vercel project config, /j/:code rewrite, api/ functions
  crates/
    kuma-protocol/                 serde mirror of packages/protocol, tested against shared fixtures
    kuma-audio/                    engine: clock, deck, mixer, ramps, limiter, adapters (no Tauri deps)
    kuma-queue/                    SQLite queue authority, outbox, ingest/reconcile
    kuma-lan/                      axum LAN HTTP/WS server, pairing token, static serving
  packages/
    protocol/                      zod schemas, state machines, envelopes, defaults, fixtures, JSON Schema export
    sync-client/                   transport-agnostic sync (outbox, ack, backoff, catch-up) + Supabase transport
    transport/                     Transport interface + LanTransport/RemoteTransport for SPAs
  prototypes/
    dual-deck/                     standalone Rust bin crate (Phase 0 spike, may depend on kuma-audio only)
  supabase/
    config.toml  migrations/  tests/   karaoke schema + pgTAP tests (local CLI only)
  docs/
    PLAN.md  REFERENCE_RESEARCH.md  LICENSES.md
    research/<slug>.md  adr/NNNN-*.md  phase0/*.md
```

## 3. Tickets

**Conventions for every ticket:** touch only the listed paths; tests must
run offline; never commit media or SoundFonts; keep Thai text as UTF-8;
acceptance commands must pass from the repo root.

### Track R: reference research (all parallel, docs only, needs web access)

Template every research ticket follows — write `docs/research/<slug>.md`
with: upstream URL + commit/tag + date; relevant features/files; reusable
libs/modules/algorithms; license (verified from the repo's LICENSE file,
linked); maintenance status; macOS ARM64 + Windows x64 compatibility;
runtime deps; latency/perf notes; integration complexity; known
limitations; recommended integration strategy; classification (Direct
dependency / Authorized code reuse / Algorithm reference / Architecture
reference / UI-UX reference only / Not recommended).

Research rules: any cloning goes into a scratch directory outside the
repo; never build or run cloned code; never copy code into the repo; do
not treat license facts as settled until confirmed from the upstream file.
Expect GPL-family for Mixxx/USDX/Performous/aubio, AGPL for Essentia,
AGPL-or-commercial for JUCE — default these to Algorithm/Architecture
reference.

Acceptance for R01-R09: file exists, every template heading present and
non-empty, every license line carries a URL to the upstream LICENSE.

| ID | Scope |
|---|---|
| R01 | watch_together reuse inventory (local read-only + GitHub `extension/`). List concrete candidates with paths: `lib/room-realtime.ts` reconnect/backoff, `lib/supabase.ts` anonymous session, the migration's RLS pattern, `qrcode.react`/`jsqr` + `app/components/qr-scanner.tsx`, `lib/youtube.ts` oEmbed check, `lib/karaoke-key.ts`, the crossfade in `youtube-player.tsx`, vendored signalsmith-stretch, vocal-remover ONNX + worklet streaming. For each: copy/reimplement/skip + license. State why the live-only room model doesn't meet the amendment. |
| R02 | SysKaraoke (functional/UI reference only: public docs/screenshots, no binaries/decompilation) + Karaoke Mugen. |
| R03 | UltraStar Deluxe + Performous: pitch detection, scoring, lyric/note formats, Thai/Unicode lyric rendering. |
| R04 | Mixxx deep dive: EngineBuffer/deck model, EngineMaster mixing, reader/caching thread + buffering, sync/beat-grid lock, AutoDJ transition scheduling, crossfader curves, how it avoids real-time-thread work. Add "Mapping to KUMA transitions" section (MIDI->MIDI, MIDI->audio without cutting vocals). |
| R05 | FluidSynth + SpessaSynth + `rustysynth` candidate. Compare SF2/SF3 support, Thai karaoke `.kar`/MIDI lyric meta events, CPU use, licensing (LGPL dynamic linking). |
| R06 | JUCE: license tiers, what we'd gain, why it's architecture reference only by default. |
| R07 | Signalsmith Stretch, Essentia, aubio: pitch/tempo, beat/key detection, onset/VAD, license consequences. |
| R08 | basic-pitch, CREPE, demucs, vocal-remover: model licenses, inference runtimes (ONNX/Core ML), offline vs real-time suitability. |
| R09 | Rust audio stack check: cpal, symphonia, rubato, midly, rustysynth, ebur128, rtrb, assert_no_alloc, Tauri 2 webview media/YouTube embed caveats, local-ip-address. |
| R10 | Consolidation (depends on R01-R09). Write `docs/REFERENCE_RESEARCH.md` (classification summary table + recommended integration strategy) and `docs/LICENSES.md` (every intended dependency: license, linking mode, obligations; reference-only list; SysKaraoke/YouTube policy notes). Acceptance: every R slug appears in both files; nothing GPL/AGPL is listed as Direct dependency. |

### Track F: foundation

| ID | Description | Acceptance | Deps |
|---|---|---|---|
| F01 | Monorepo scaffold: pnpm workspace, `tsconfig.base.json`, empty Cargo workspace, `.gitignore` (node, target, `*.sf2`, media, `.env*`), `.editorconfig`, README stub, `AGENTS.md` with section 5 guardrails, `docs/PLAN.md` (this plan). | `pnpm install && pnpm -r test` exits 0; `cargo metadata` succeeds. | none |
| F02 | CI on `macos-14` and `windows-latest`: `pnpm -r test`, `cargo test --workspace`, `cargo clippy -D warnings`. | Workflow YAML valid (`actionlint`). | F01 |
| F03 | ADRs: 0001 stack, 0002 authority split, 0003 sync placement, 0004 privacy, 0005 Supabase project isolation. | Five files in `docs/adr/`. | none |
| E01 | Deployment options evaluation: separate Supabase+Vercel vs. shared project with `karaoke` schema vs. self-hosted Supabase. Cover Realtime limits, cost, cold starts, mobile-data reachability. Read-only. | `docs/phase0/deployment-options.md` with a recommendation that **requires user sign-off**. | none |

### Track P: protocol (P01 blocks most other code tickets)

| ID | Description | Acceptance | Deps |
|---|---|---|---|
| P01 | `packages/protocol`: zod `SongRequest` (requestId UUIDv7, sessionId, guestId, singerName, songId, mediaSource enum midi/local_audio/local_video/youtube, pitchAdj semitones int +-12, tempoAdj ratio 0.5-2, timestamp, status, idempotencyKey). Valid/invalid JSON fixtures. | `pnpm -F @kuma/protocol test` | F01 |
| P02 | Request state machine as pure functions. States per amendment sec. 3. `canTransition(from,to,actor)` (actor remote/host/guest/admin), `applyTransition`. Terminal states final; illegal transitions -> typed errors. | Tests cover every legal pair + sample illegal ones. | P01 |
| P03 | Sync envelopes: `Event{eventId,sessionId,seq,queueVersion,type,payload,origin,sentAt}`, `Ack`, `Command{commandId,expectedQueueVersion,...}`. Helpers: `isStale`, `dedupe`, `nextCursor`. | Tests cover duplicates, out-of-order events, stale commands. | P01 |
| P04 | Playback types/defaults: `DeckState` machine, `TransitionMode` enum (7 modes), `SourceCapabilities`, `VocalProtectionPolicy` flags, `SeamlessSettings`. | Test asserts amendment sec. 10 defaults. | P01 |
| P05 | JSON Schema export to `packages/protocol/schema/`, plus `crates/kuma-protocol` serde types that deserialize every valid fixture and reject every invalid one. | `pnpm -F @kuma/protocol build:schema && cargo test -p kuma-protocol` | P02, P03, P04 |

### Track A: audio spike (Phase 0, Rust only, parallel after F01)

| ID | Description | Acceptance | Deps |
|---|---|---|---|
| A01 | `crates/kuma-audio` core: frame-counter `Clock`, `Source` trait, `Mixer` (2 decks, per-deck/master gain, smoothed ramps, linear+equal-power). Offline rendering only. | `cargo test -p kuma-audio`: equal-power crossfade keeps summed power within 0.5 dB; largest step between adjacent samples under threshold; `assert_no_alloc` wraps `process()`. | F01 |
| A02 | Deck lifecycle + preparation worker thread; heavy init off-thread, lock-free handover; configurable preload limit/memory budget. | Tests: state transitions, preload cap enforced, failed prep -> Failed without touching active deck. | A01 |
| A03 | Local audio adapter: symphonia decode + rubato resample. WAV fixture generated in test. | `cargo test -p kuma-audio audio_adapter` | A01 |
| A04 | MIDI adapter: midly + rustysynth, tempo map, all-notes-off/sustain reset/controller reset on stop/handoff. Synth tests gated on `KUMA_TEST_SF2`. | Tests pass; no stuck notes after forced stop. | A01 |
| A05 | Gapless + Smart Nonstop + crossfade scheduler at exact frame positions. RMS silence trim with minimum-rest guard. Peak limiter + headroom for dual-deck play. | Offline A->B gapless gives 0 gap frames; crossfade peak <= limiter ceiling; interior rest shorter than guard is kept. | A02, A03 |
| A06 | `prototypes/dual-deck` bin: cpal output, lock-free command queue, underrun counter, device-lost detection. Plays WAV/MIDI playlist gapless or crossfade; writes JSON metrics (gap samples, underruns, peak dBFS, CPU%, RSS growth). | `cargo build -p dual-deck` on CI both OSes. Real-hardware metrics run by user/orchestrator, not the worker. | A04, A05 |
| A07 | Phase 0 measurement harness: 100 consecutive offline transitions (MIDI->MIDI, MIDI->audio, audio->MIDI) + `docs/phase0/transition-metrics.md` template for real-hardware results (macOS ARM64, Windows x64). | Offline harness reports 0 unintended gaps, no RSS growth above budget. | A06 |
| A08 | Spike: Tauri webview playing local video muted, synced to external clock; YouTube IFrame in a Tauri window on WKWebView and WebView2. Record which origin/referrer config works. | `docs/phase0/webview-media-spike.md` + minimal repro under `prototypes/webview-media/`. | D01 |

### Track S: remote server

| ID | Description | Acceptance | Deps |
|---|---|---|---|
| S01 | `supabase/migrations`, `karaoke` schema only. Tables: `sessions` (join_code, host_device_id, queue_version), `guests`, `host_devices`, `library_items` (metadata only), `song_requests` (UNIQUE session_id+idempotency_key), `session_events` (per-session seq). RLS on all tables. RPCs: `join_session`, `submit_request` (idempotent), `host_update_request_status`, `host_command` (checks expected_queue_version), `fetch_events_since`. Realtime policy modeled on watch_together's pattern. | `supabase db reset && supabase test db` (pgTAP) on local stack: duplicate submit, illegal transition, stale version, cross-session access. Never linked to a remote project. | P02, P03 |
| S02 | `apps/remote-web`: Vercel config hosting user-panel/admin-panel builds, `/j/:code` rewrite, `api/video` (oEmbed check reimplemented from R01's notes, not copied without its license note). `.env.example` placeholders only. | `pnpm -F remote-web build`; unit test for oEmbed parser. | F01, R01 |
| S03 | `packages/transport`: `Transport` interface (join, submitRequest, subscribeQueue, cancelRequest), `RemoteTransport` (supabase-js, anonymous session like watch_together's `ensureSession`), `FakeTransport` for tests. | `pnpm -F @kuma/transport test` against the fake. | P03, S01 (types only) |

### Track D: desktop host

| ID | Description | Acceptance | Deps |
|---|---|---|---|
| D01 | `apps/desktop` Tauri 2 scaffold: two windows (TV Display fullscreen-capable, Host Control), Vite+React UI, ping IPC command. | `pnpm -F desktop tauri build --debug` on macOS CI; `cargo test -p kuma-desktop`. | F01 |
| D02 | `crates/kuma-queue`: SQLite schema (requests, queue+queue_version, outbox, sync_cursor, playback history, presets). Idempotent `ingest(request)` keyed by request ID + idempotency key; transitions validated against kuma-protocol. | `cargo test -p kuma-queue`: double ingest -> one row; version bumps on every queue mutation; state survives reopening DB. | P05 |
| D03 | `kuma-queue` reconciliation: `reconcile(remote_batch, local_state)` never interrupts/duplicates the currently Playing item, applies remote cancellations only to not-yet-Playing items, host-wins conflict resolution for execution, queues local status changes into outbox. | Tests: disconnect during playback then reconnect with duplicated/out-of-order/cancelled events -> exactly one play per request. | D02 |
| D04 | `crates/kuma-lan`: axum server, configurable port, pairing token (QR-encoded), `GET /` static dir, `/ws` pushing queue snapshots/diffs, accepts Commands checked for staleness. Depends on a `QueueStore` trait, not directly on D02. | `cargo test -p kuma-lan` with tokio-tungstenite client: bad token rejected, stale command typed-rejected. | P05 |
| D05 | `LanTransport` in packages/transport + `apps/user-panel` SPA: join screen, song search over library_items, submit with client-generated idempotency key, live status list. Transport chosen by URL (remote vs LAN). | `pnpm -F user-panel test` (RTL against FakeTransport) and `build`. | S03, D04 (protocol only) |
| D06 | `apps/admin-panel` SPA stub: queue view + reorder/cancel over Transport, placeholder "Seamless Playback" section bound to SeamlessSettings defaults (LAN only). | `pnpm -F admin-panel test` and `build`. | S03, P04 |
| D07 | LAN URL + QR: detect LAN IPv4 in Rust, expose `get_join_urls` over IPC. TV Display shows remote QR when online, LAN fallback QR when offline. | Rust unit test for URL formatting; component test for QR switching on connectivity change. | D01, D04 |

### Track W: sync (Phase 0 validation, then Phase 1 wiring)

| ID | Description | Acceptance | Deps |
|---|---|---|---|
| W01 | `packages/sync-client`: transport-agnostic outbox, acks, exponential backoff + jitter, cursor catch-up via `fetchSince(lastSeq)` after every (re)connect, dedupe by eventId. Built against an in-memory fake transport. | `pnpm -F @kuma/sync-client test`: drop mid-stream, duplicates, out-of-order events, replay after restart - no loss, no duplicates. | P03 |
| W02 | Supabase adapter for sync-client: `postgres_changes` as push hint, `fetch_events_since` RPC as durable source. | Integration test against local Supabase stack (skipped without `SUPABASE_LOCAL=1`). | W01, S01 |
| W03 | Host bridge: desktop webview runs sync-client. Tauri commands `queue_ingest`, `outbox_take`, `outbox_ack`, `cursor_get/set` backed by kuma-queue. Webview reload resumes from Rust cursor. | `cargo test` for commands + vitest with mocked `invoke` confirming cursor round-trip. | D01, D03, W01 |

## 4. Ordering and parallelism

- **Wave 0 (fully parallel):** R01-R09; F01, F03, E01.
- **Wave 1 (after F01):** F02, P01, A01, D01; R10 once R01-R09 are done.
- **Wave 2:** P02, P03, P04 (after P01); A02, A03, A04 (after A01); A08
  (after D01); S02 (after R01).
- **Wave 3:** P05; S01, S03; W01; A05.
- **Wave 4:** D02, D04; W02; A06.
- **Wave 5:** D03, D07, W03; D05, D06; A07.

**Gate G1 (end of Phase 0 — decided by orchestrator/user, not a worker):**
R10 reviewed; A07 real-hardware metrics exist for macOS ARM64 (Windows x64
if available); A08 webview/YouTube results exist; W02 sync validated; E01
isolation choice signed off. If cpal/rustysynth miss the targets, switch
the MIDI adapter to FluidSynth over dynamic FFI before Phase 2. Do not
claim "seamless" until these numbers exist.

**Critical-path chain:** F01 -> P01 -> P02/P03 -> P05 -> D02 -> D03 -> W03.

## 5. Guardrails (also copied into `AGENTS.md`; every worker prompt must include them)

1. **Never modify `/Volumes/DriveG/dev/workspace/github/watch_together`**:
   no edits, `npm install`, builds, `git` writes, or `next dev` (it
   rewrites AGENTS.md). Read only. Copy patterns with attribution. Never
   touch its Vercel project, Supabase project, or production services.
2. **No production migrations.** Supabase work runs only on the local CLI
   stack. No `supabase link`/`db push` without explicit user approval.
   Publishable/anonymous keys only — never a `service_role` key in client
   code or the repo, never commit secrets or `.env` files.
3. **Privacy.** Sync song *metadata* only. Never upload local MIDI, audio,
   video, SoundFonts, or microphone recordings to the remote server without
   explicit user authorization (ADR-0004).
4. **YouTube.** Official IFrame API only. No ad skipping/blocking, no
   restriction bypass. No gapless/seamless claims for network media; show
   accurate status when it can't be guaranteed.
5. **SysKaraoke** is a functional/UI reference only. No decompiling,
   reverse engineering, or reuse of its assets.
6. **Licenses.** No GPL or AGPL code copied/linked (Mixxx, USDX,
   Performous, aubio, Essentia, JUCE-AGPL) unless `LICENSES.md` and the
   user approve it. Every vendored file keeps its notice and gets an entry
   in `docs/LICENSES.md`.
7. **Real-time rule.** Nothing on the audio callback may allocate, lock,
   do I/O, or log. Heavy preparation happens on worker threads.
8. Do not commit media, SoundFonts, or model weights. Tests are offline
   and deterministic.
9. Never weaken vocal protection or Contest Mode finalization (amendment
   sec. 8): transition/bridge audio is excluded from the scoring timeline.
10. Next.js 16 differs from training data. Any worker who adds Next must
    read the installed `node_modules/next/dist/docs` first.

## 6. Later phases (context only, not ticketed here)

- **Phase 2:** MIDI/local media playback, Thai lyrics, SoundFonts, Dual
  Deck in the app, gapless, Smart Nonstop, basic crossfade, preloading,
  local fallback.
- **Phase 3:** pro mixer, EQ/DSP, mic effects, loudness normalization.
- **Phase 4:** judge, automatic/hybrid scoring, competition management.
- **Phase 5:** advanced AutoMix, BeatMix, MIDI Medley, Live Band
  transitions, Ambient Bridge.
- **Phase 6:** AI audio processing, VST/AU instruments, smart arrangement,
  production hardening.
- **Acceptance suite:** amendment sec. 13 tests, tracked from Phase 2,
  seeded by A07.
