# ADR-0005: Supabase/Vercel Project Isolation

## Status

Accepted

## Context

KUMA Karaoke Studio reuses infrastructure patterns from the `watch_together` reference repo (Supabase anonymous auth, private-channel RLS, Vercel hosting) but requires a new persistent request/queue model and independent application namespace (docs/PLAN.md sections 0-1, docs/ARCHITECTURE_AMENDMENT.md section 1). `watch_together` is a separate production application with its own Supabase/Vercel projects and services. Accidental coupling or writes to its production resources would be destructive and violate project guardrails.

## Decision

- **Default to a separate Supabase project and a separate Vercel project for KUMA Karaoke Studio.** All KUMA database objects live inside a `karaoke` schema.
- **Putting the `karaoke` schema inside `watch_together`'s existing Supabase project requires explicit user sign-off.** Without that sign-off, workers must not target or assume the shared-project option.
- **Never touch `watch_together`'s production Supabase/Vercel project or production services.** Also never modify `/Volumes/DriveG/dev/workspace/github/watch_together` (no edits, no `npm install`, no builds, no `git` writes, no `next dev`).
- **No production migrations.** Supabase work runs only on the local Supabase CLI stack. No `supabase link` / `db push` without explicit user approval.
- **Deployment choice is evaluated, not silently made.** `docs/phase0/deployment-options.md` (E01) compares separate Supabase+Vercel vs shared project with `karaoke` schema vs self-hosted Supabase (Realtime limits, cost, cold starts, mobile-data reachability) and gives a recommendation that requires user sign-off.

## Consequences

- KUMA can evolve its schema/RPCs/RLS policies independently without risking Watch Together production behavior.
- Local-first Supabase CLI workflow prevents accidental production schema changes during development.
- Separate projects may carry separate cost/operational overhead; E01 documents the tradeoff and the sign-off requirement.
- Any future decision to share a Supabase project is an explicit, user-approved exception, not the default.

## Update 2026-12-05 — isolation now also covers `mhee-dev.rbru.ac.th` and the Public Relay split

Per ADR-0001's Update, the remote server is split into a Supabase **Public Relay** (write-only song-request intake) and a Laravel **backend** self-hosted on the user's own university server, `mhee-dev.rbru.ac.th`. This ADR's guardrails extend to that split:

- The Supabase project used for the Public Relay is still a separate, independent project from `watch_together`'s — the isolation rule above is unchanged for it, it just now holds a narrower schema (request intake + idempotency only; no queue/judge/admin RPCs, those moved to Laravel).
- `mhee-dev.rbru.ac.th` is the user's own university server, used **only for this event** (the user's words: "ได้เฉพาะงานนี้ เป็นงานปีใหม่" — authorized for this New Year event only). Do not assume standing authorization to deploy other KUMA components there, run it long-term, or expose it beyond the event.
- The Cloudflare Tunnel that makes `mhee-dev` reachable from outside the LAN during the event is started and stopped around the event window, on the user's own say — it is not a permanent public exposure of a university server, and no worker or automation should start it, change its target, or widen what it exposes without the user doing so or explicitly asking for it in chat each time.
- Nothing changes about `watch_together`: still read-only, never modified, never shares infrastructure with either the Public Relay or the Laravel backend.