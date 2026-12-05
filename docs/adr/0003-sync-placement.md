# ADR-0003: Sync Transport Placement and Durable State

## Status

Accepted

## Context

The desktop host must sync with the remote Supabase server (durable request/event log, Realtime push, catch-up after reconnect) while keeping local playback authoritative and offline-resilient (docs/ARCHITECTURE_AMENDMENT.md sections 1, 3, 11). There is no mature Rust Supabase Realtime client. The host also needs durable queue/outbox/cursor state that survives UI/webview reloads and supports idempotent reconciliation (docs/PLAN.md section 1 "Sync placement", Tracks D/W).

## Decision

- **Sync transport runs as TypeScript (`supabase-js`) inside the host's main webview** (`packages/sync-client`), not as a Rust-native Supabase client.
- **The webview transport is bridged to Rust via Tauri IPC.** The webview runs the sync client; Rust exposes commands for queue ingest and outbox/cursor persistence.
- **Durable queue, outbox, and last-seen `seq` cursor live in Rust/SQLite.** The Rust side (`kuma-queue` / desktop commands) is the durable authority for accepted requests, active queue state, outbox, and sync cursor. A webview reload loses nothing because it resumes from the Rust-stored cursor.
- **Realtime is a push hint only.** Supabase Realtime (`postgres_changes`/broadcast) signals change; after every (re)connect the client catches up via `fetch_events_since(session_id, last_seq)`. Dedupe is by event ID; stale/out-of-order handling is explicit.
- **Fallback (Phase 0 spike gate):** if the webview-bridge approach fails its Phase 0 spike, speak PostgREST + the Phoenix Realtime protocol directly from Rust (`reqwest` + `tokio-tungstenite`).

## Consequences

- Reuses the mature `supabase-js` client and existing Supabase patterns, reducing protocol risk in TypeScript.
- Introduces a webview<->Rust boundary for sync; IPC contracts (`queue_ingest`, `outbox_take`, `outbox_ack`, `cursor_get/set`) must be explicit and tested.
- Durability is preserved across webview reloads/crashes because cursor/outbox/queue are in Rust/SQLite, not in webview memory.
- The fallback path keeps an escape hatch but would require implementing/maintaining PostgREST + Phoenix Realtime protocol handling in Rust; it is only chosen if the primary bridge fails the spike.
- Sync correctness relies on catch-up + dedupe + idempotency, not on broadcast reliability.