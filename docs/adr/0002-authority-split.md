# ADR-0002: Authority Split Between Remote Server and Desktop Host

## Status

Accepted

## Context

KUMA Karaoke Studio uses a hybrid local+remote architecture (docs/ARCHITECTURE_AMENDMENT.md). Users submit song requests over mobile data/any internet connection via a remote server, while real-time audio and playback execute on a local desktop host. The host must keep playing and managing the locally available queue if internet access is lost, and must reconcile safely when the connection returns. The reference `watch_together` model (host page authoritative, live-only broadcast, not persisted) cannot satisfy persistent delivery, idempotency, queue versioning, or pending-request recovery.

## Decision

- **The remote server is authoritative for submitted requests and their delivery status.** It owns session management, QR-based room joining, guest identities, song request/order intake, request delivery status, queue synchronization records, song library metadata synchronization, remote administration, and realtime event delivery for those concerns.
- **The desktop host is authoritative for actual playback and active queue execution.** It owns the real-time audio path, MIDI/local audio/video/YouTube playback adapters, SoundFont/VST-AU/DSP/mic processing, automatic scoring, Dual Deck playback, AutoMix, lyrics rendering, local song library, local database, playback state, audio device management, and offline fallback.
- **Reconciliation rules between remote orders and the local playback queue must be explicit.** The protocol carries command acknowledgements, automatic reconnection, persistent event delivery, duplicate prevention, queue versioning, idempotent request processing, stale command rejection, pending request recovery, and conflict resolution.
- **Conflict/loss behavior:** if internet access is lost, the host continues playing and managing the locally available queue. When the connection returns, pending requests are reconciled without duplicating or unexpectedly interrupting songs. Remote commands that are stale (wrong `expected_queue_version`) are rejected with a typed error.
- **Real-time audio never routes through the remote server.** The desktop host initiates outbound connections to the remote server; no port forwarding or public exposure of the desktop machine is required.

## Consequences

- Submitted request state and delivery status are durable and queryable on the server; playback truth (what is actually playing/prepared/failed on hardware) lives on the host.
- Sync is not "server wins everything": host-wins execution prevents remote reconciliation from interrupting or duplicating the currently Playing item (see Track D reconciliation ticket intent).
- The system requires explicit reconciliation logic (`reconcile(remote_batch, local_state)`) and versioned commands, not simple last-write-wins.
- Offline operation is a first-class mode, not an error state: local queue/playback continues, and recovery merges pending events safely after reconnect.