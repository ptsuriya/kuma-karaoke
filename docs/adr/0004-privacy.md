# ADR-0004: Privacy and Data-Minimization for Sync

## Status

Accepted

## Context

KUMA Karaoke Studio synchronizes session and queue data through a remote Supabase server so users can request songs over mobile data/any internet connection (docs/ARCHITECTURE_AMENDMENT.md sections 1-3, 11). The desktop host holds sensitive local media and performance inputs (local MIDI/audio/video files, microphone processing/recordings, SoundFonts) that are not required for remote song ordering. The project also has an explicit guardrail to protect user privacy and avoid accidental data exfiltration.

## Decision

- **Sync song metadata only by default.** Remote synchronization covers session/request/queue metadata needed for ordering and coordination (e.g., song identity/metadata, request state, delivery/sync events), not media payloads.
- **Never upload local MIDI, audio, video, or microphone recordings to the remote server without explicit user authorization.** This applies to local song files, SoundFonts, microphone recordings, and any derived uploads not explicitly authorized by the user.
- **Offline/local data remains on the desktop host.** The local song library, accepted song requests, active playback queue, audio presets, already-synchronized judge scores, competition configuration, and playback history are retained locally for offline resilience; only metadata/sync records intended by the protocol are exchanged with the server.
- **No secrets or private media in the repo/client config.** Publishable/anonymous keys only; never a `service_role` key in client code or the repo; never commit secrets or `.env` files (operational guardrail aligned with this privacy boundary).

## Consequences

- Reduces privacy risk and bandwidth/storage cost by keeping heavy/sensitive media local.
- Remote users can discover/request songs based on synchronized metadata, but playback uses local host resources.
- Any future feature that needs uploading media/recordings requires an explicit user-authorization flow and a deliberate design change; it is not implied by sync.
- Tests and development must not use real private media/uploads; fixtures remain synthetic/offline.