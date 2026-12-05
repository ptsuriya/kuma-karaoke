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