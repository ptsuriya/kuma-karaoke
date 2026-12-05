# ADR-0001: Application Stack

## Status

Accepted

## Context

KUMA Karaoke Studio needs a hybrid local+remote architecture (docs/ARCHITECTURE_AMENDMENT.md): a remote server for session/request/sync over mobile data, and a desktop host that owns real-time audio, playback, and offline fallback. The reference `watch_together` repo uses Next.js 16 + React 19 on Vercel with Supabase (anonymous auth, Realtime broadcast/presence on private channels gated by RLS) and no custom server. Its room model is live-only (broadcast, not persisted) and cannot satisfy persistent event delivery, idempotency, queue versioning, or pending-request recovery. Vercel cannot host long-lived sockets. A desktop audio engine must never allocate/lock/do I/O/log on the real-time audio callback and must support dual-deck, MIDI, local media, and measured gapless transitions.

## Decision

- **Remote server:** Supabase (Postgres + Realtime + Auth) + Vercel.
  - Durable log in Postgres (`song_requests`, `session_events`) with a monotonically increasing `seq` per session.
  - Idempotency via `UNIQUE(session_id, idempotency_key)`.
  - State transitions and host commands via `SECURITY DEFINER` RPCs that check legal transitions, actor authority, and `expected_queue_version`; stale commands rejected with a typed error.
  - "WebSocket sync" uses Supabase Realtime (`postgres_changes`/broadcast) only as a push hint; after every reconnect clients catch up with `fetch_events_since(session_id, last_seq)`. Broadcast is never the source of truth. No custom socket.io/ws server.
  - Desktop connection is outbound only (HTTPS + WSS to Supabase); no port forwarding.
- **Desktop host:** Tauri 2 + Rust.
  - In-process Rust audio engine: `cpal` output (CoreAudio/WASAPI), `symphonia` decode + `rubato` resample, `midly` MIDI parsing, `rustysynth` (MIT) SoundFont rendering with fallback FluidSynth (LGPL-2.1) via dynamic FFI, Signalsmith Stretch (MIT, C++) via FFI for pitch/tempo, `ebur128` loudness, `rtrb`/triple buffer lock-free handoff, `assert_no_alloc` in tests to prove the audio callback never allocates.
  - Local authoritative state in SQLite (`rusqlite`, bundled): queue, accepted requests, outbox, presets, history.
  - Embedded `axum` HTTP/WebSocket server for direct low-latency Admin Panel control and local-fallback User Panel.
  - Known Tauri risks (each a Phase 0 spike): WKWebView/WebView2 differences for local video and the YouTube IFrame; `tauri://` origin may break embeds.
  - YouTube adapter capabilities: `sampleAccurate: false`, `mixable: false`, `beatSync: false`; transitions are volume ramps via the IFrame API; status shown as "best effort".
- **UI surfaces:** React + Vite SPAs, each with a transport interface.
  - TV Display: host Tauri webview window (`apps/desktop/ui`), Tauri IPC.
  - User Panel: `apps/user-panel`, a `Transport` interface with `RemoteTransport` (supabase-js, mobile data) and `LanTransport` (WebSocket to the host's axum server). Same build deployed to Vercel and embedded in the host, served at `http://<lan-ip>:<port>/`. Not Next.js (LAN fallback requires a plain static SPA).
  - Admin Panel: `apps/admin-panel`; mixer/seamless controls LAN-only; queue/session admin over either transport.
  - Hosting: `apps/remote-web` is the Vercel project (the two SPAs, `/j/:code` QR landing rewrite, 1-2 Vercel functions such as YouTube oEmbed lookup). Plain Vite + `vercel.json` is enough; Next.js optional later (if added, read installed `node_modules/next/dist/docs` first).
- **Tooling:** pnpm workspaces + vitest (TypeScript); Cargo workspace (Rust). GitHub Actions matrix: `macos-14` (ARM64) and `windows-latest` (x64).

**Why not JUCE:** AGPLv3 or paid commercial license; architecture reference only unless the user buys a license.

**Why not Electron + native addon:** heavier runtime and a second runtime boundary around the audio thread.

## Consequences

- Reuse from `watch_together` is limited to infrastructure/patterns (Vercel hosting, Supabase anonymous auth, private-channel RLS, QR libraries, oEmbed check); the request/queue model is new persistent Postgres.
- The real-time audio path stays in-process Rust with no server round-trip and no UI/runtime boundary on the callback.
- Tauri webview and YouTube embed behavior are unproven; Phase 0 spikes (A08 and related) must validate them before relying on them.
- The MIDI adapter may need to switch to FluidSynth over dynamic FFI if `cpal`/`rustysynth` miss targets (decided at Gate G1, not by a worker).
- No "seamless" playback claim until measured and verified on actual target hardware (macOS ARM64, Windows x64).