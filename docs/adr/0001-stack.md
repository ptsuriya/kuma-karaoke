# ADR-0001: Application Stack

## Status

Accepted

## Context

KUMA Karaoke Studio needs a hybrid local+remote architecture (docs/ARCHITECTURE_AMENDMENT.md): a remote server for session/request/sync over mobile data, and a desktop host that owns real-time audio, playback, and offline fallback. The reference `watch_together` repo uses Next.js 16 + React 19 on Vercel with Supabase (anonymous auth, Realtime broadcast/presence on private channels gated by RLS) and no custom server. Its room model is live-only (broadcast, not persisted) and cannot satisfy persistent event delivery, idempotency, queue versioning, or pending-request recovery. Vercel cannot host long-lived sockets. A desktop audio engine must never allocate/lock/do I/O/log on the real-time audio callback and must support dual-deck, MIDI, local media, and measured gapless transitions.

## Decision (superseded in part — see Update 2026-12-05 below)

- **Remote server (original, Supabase-only version — kept for the Public Relay role, see Update):** Supabase (Postgres + Realtime + Auth) + Vercel.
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

## Update 2026-12-05 — split remote server: Public Relay (Supabase) + Backend (Laravel on mhee-dev)

User decision, superseding the single-Supabase remote server above for the real deployment target (a one-off New Year event). Context: the user's own server, `mhee-dev.rbru.ac.th`, is reachable only from the university LAN, not the public internet, and the user is a Laravel developer. The remote server responsibilities from docs/ARCHITECTURE_AMENDMENT.md section 1 are now split in two:

- **Public Relay — Supabase + Vercel (kept from the original decision above, scope narrowed).** The only publicly, always-reachable piece. Write-only: accepts song requests from guests on mobile data / outside the university LAN (`POST /requests`, idempotent) and exposes nothing else — no queue state, no session data, no read endpoints are public. `mhee-dev` pulls new requests from it (`GET /events?since=`) and reconciles them into its own queue using the same idempotent/pending-recovery rules already specified for remote↔host sync. This reuses the Supabase schema design from the original ticket S01 (`song_requests`, `session_events`, idempotency key, `seq`), minus the RPCs for queue/judge/admin, which move to Laravel.
- **Backend — Laravel (PHP) + Laravel Reverb, self-hosted on `mhee-dev.rbru.ac.th`.** Owns everything the amendment assigns to the "Remote Server" except public request intake: session management, QR-based room joining, guest identities, queue synchronization and authority, song library metadata, remote administration, judge authentication, judge score submission, audience voting, competition results, and realtime event delivery to clients on the university LAN. Realtime is Laravel Reverb (self-hosted WebSocket server), not Supabase Realtime.
- **Public reachability for guests outside the LAN:** a Cloudflare Tunnel (free), run from inside the university LAN, exposes a public URL for the event's duration only; it is torn down after the event. This is an outbound-only connection from the LAN side (consistent with the desktop host's own outbound-only rule), so it needs no firewall change or port-forward from university IT. If the tunnel or the Laravel backend is unreachable during the event, guests outside the LAN still reach the Supabase Public Relay directly (it does not depend on the tunnel), and their requests are reconciled once `mhee-dev` is back.
- **Scope split by network, not by feature parity (user decision):**
  - Inside the university LAN (direct to `mhee-dev`): full User/Admin Panel — request a song, adjust pitch, and (future phase, not yet designed) mini-games/audience reactions. A placeholder field is reserved in the request/event schema for this later feature; no mini-game logic is built now.
  - Outside the LAN (via the Supabase Public Relay): request a song only. No pitch adjustment, no mini-game, no queue visibility, by design — the Public Relay stays a thin, low-privilege write-only intake to keep its public attack surface small.
- **Desktop Host is unchanged:** it still talks only to "the backend" over outbound HTTPS/WebSocket — now Laravel+Reverb on `mhee-dev` instead of Supabase. The Tauri/Rust/audio-engine decision above is unaffected.
- Track S tickets (S01-S03) are rewritten accordingly: a thin Supabase relay ticket plus new Laravel backend tickets. ADR-0005 is updated to match (isolation now means: never touch watch_together's Supabase/Vercel project, and never expose `mhee-dev` beyond the event's Cloudflare Tunnel without the user's explicit OK each time).