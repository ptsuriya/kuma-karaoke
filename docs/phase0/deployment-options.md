# E01 — Remote Server Deployment Isolation Options

Read-only analysis for the KUMA Karaoke Studio remote server. No code, schema,
project, or infrastructure is changed by this document. It supports the
isolation guardrail in [docs/PLAN.md](../PLAN.md) section 1 and
[docs/ARCHITECTURE_AMENDMENT.md](../ARCHITECTURE_AMENDMENT.md) section 1, and
informs ADR-0005.

The remote server hosts session management, QR room joining, guest identities,
song requests, queue sync, song-library metadata sync, judging/voting, and
Realtime push. Guests join from phones over cellular data or any internet
connection, and the desktop host connects outbound only (HTTPS + WSS).

> Cost and limit figures below are **rough estimates** gathered at research
> time. Vendor pricing and quotas change; every number must be re-checked
> against current official pricing before any commitment. Treat them as
> order-of-magnitude guidance, not quotes.

## Options

1. **Separate Supabase project + separate Vercel project**, all objects in a
   `karaoke` schema. The plan's current default (ADR-0005).
2. **Shared project:** `karaoke` schema inside watch_together's existing
   Supabase project, reusing its Vercel project.
3. **Self-hosted Supabase** (VPS or Fly.io) instead of Supabase Cloud, with a
   separate web/app deployment for the SPA and API functions.

---

## Option 1 — Separate Supabase + separate Vercel (default)

Two independent cloud projects. The `karaoke` schema lives in a Supabase
project that watch_together does not use; the SPA and API functions deploy to a
dedicated Vercel project.

### Realtime connection / message limits
- Limits apply to this project alone, so karaoke traffic cannot crowd
  watch_together. Plan quotas scale with the project tier (generous for a
  single venue/session; a few hundred concurrent guest phones per venue fits
  typical entry tiers, with room to raise on request).
- Realtime is a persistent WebSocket, so per-message cost is not a cold start.
  Message volume is bounded by `seq` event fan-out per session; keep
  `postgres_changes`/broadcast as a **push hint only** and catch up via
  `fetch_events_since` so a dropped message never loses state.

### Cost (rough)
- Supabase: a paid tier is advisable for production (free tiers may pause on
  inactivity and cap connections/messages); budget roughly the low tens of USD
  per month plus usage overages.
- Vercel: a paid plan may be needed for commercial use and team access; budget
  roughly the low-to-mid tens of USD per month per seat.
- **Estimate:** ~USD 40–90 / month total before heavy usage; small venues run
  cheaply, high-traffic nights add Realtime/function overage.

### Cold starts
- Supabase Cloud runs a dedicated, warm Postgres/Realtime instance; no
  per-request cold start for Realtime or database calls. The free tier's
  inactivity pause is the main "cold" risk — another reason to run paid.
- Vercel serverless functions (e.g. YouTube oEmbed preflight, metadata writes)
  can cold-start; keep them small, cache aggressively, and treat them as
  best-effort hints. Realtime/DB paths do not go through them.

### Mobile-data reachability
- Public Supabase HTTPS/WSS endpoints plus a Vercel-hosted SPA on a public
  domain: reachable from any carrier with internet, no LAN requirement, no
  port forwarding. This directly satisfies the amendment's "mobile data or any
  available internet connection" requirement. Provide the local fallback URL +
  QR when the remote is unreachable.

### Operational burden
- Lowest of the three. Vendor handles upgrades, backups, scaling, TLS. Owner
  manages schema migrations (local CLI stack only), RLS/RPCs, keys, and
  monitoring.

### Risk to watch_together
- Lowest: separate projects mean no shared quota, compute, auth pool, or
  deploy pipeline. A bad migration or traffic spike cannot touch the
  production app. Aligns with the guardrail "never touch its production
  services."

---

## Option 2 — Shared Supabase project + reused Vercel project

Add a `karaoke` schema to watch_together's existing Supabase project and host
KUMA in its Vercel project. Requires explicit user sign-off (ADR-0005).

### Realtime connection / message limits
- **Shared project-level quota.** Total concurrent connections and monthly
  messages are pooled across both apps. A busy karaoke night can exhaust the
  connection/message budget the production app relies on. Namespacing the
  schema does not namespace Realtime quotas.

### Cost (rough)
- Marginal: reuses existing paid capacity, so near-zero added subscription
  cost until overages. That apparent saving is offset by the risk below and by
  the difficulty of attributing and capping usage.
- **Estimate:** ~USD 0–20 / month incremental, but with unbounded shared
  overage risk.

### Cold starts
- Same warm Supabase instance and same Vercel functions; no additional cold
  starts beyond what the host app already tolerates. Slight gain over Option 1
  in the Vercel-function case only because infrastructure is already warm.

### Mobile-data reachability
- Equivalent to Option 1: public HTTPS/WSS + Vercel domain already reachable
  from cellular. No advantage, no regression.

### Operational burden
- Lower setup effort, but higher ongoing coupling cost: shared migration
  history, shared auth/user pool (anonymous identities mix), shared backups
  and restore blast radius, coordinated upgrades, and access-control
  complexity. Any change must be reviewed against both apps.

### Risk to watch_together's production app
- **Highest risk of the cloud options.** Shared Postgres compute, connection
  pool, and Realtime tenant mean a runaway query, connection storm, RLS
  mistake, or migration error in the `karaoke` schema can degrade or break
  watch_together. Shared anonymous auth users and shared Vercel
  deploy/env/quota create cross-application blast radius. This conflicts with
  the guardrail to not modify or disrupt the production app, and with the
  amendment's "independent application, API namespace, and database or
  isolated database schema" requirement — a schema inside the same project is
  isolation by convention, not by boundary.

---

## Option 3 — Self-hosted Supabase (VPS or Fly.io)

Run the Supabase stack (Postgres, Realtime, Auth/GoTrue, API gateway, storage)
yourself on a VPS or Fly.io, with the SPA/API on any static/edge host.

### Realtime connection / message limits
- No vendor quota, but **your hardware is the limit.** Realtime fan-out,
  Postgres connections, and WebSocket concurrency must be sized, tuned, and
  horizontally scaled manually (Realtime clustering and a Redis/presence layer
  become your responsibility as usage grows). Finite, owned capacity.

### Cost (rough)
- A single small-to-mid VPS or Fly.io machine with a persistent volume is
  roughly the low tens of USD per month, plus a domain/TLS and backup storage.
  Add cost and complexity as you scale out for Realtime concurrency.
- **Estimate:** ~USD 10–60 / month for a modest single-node setup; a
  high-availability, multi-node Realtime deployment costs materially more and
  in engineering time.

### Cold starts
- A dedicated always-on machine has no per-request cold start. **Fly.io
  scale-to-zero and volume-attached machines can cold-start** and cannot scale
  horizontally across regions while a single volume pins the machine to one
  region — a real risk for a QR-joined crowd arriving all at once.

### Mobile-data reachability
- Reachable from cellular **only if** you provision a public domain, valid TLS,
  DNS, and reliable inbound ingress (reverse proxy / load balancer). No port
  forwarding on the desktop is needed, but *you* now own public reachability,
  certificate renewal, and DDoS/abuse handling. A single-region host adds
  latency for distant guests.

### Operational burden
- **Highest.** You own OS patching, Postgres backups/restores/PITR, Realtime
  upgrades (which have had breaking changes across versions), Auth, secrets,
  TLS, monitoring, incident response, and scaling. This is ongoing engineering
  work, not a one-time setup, and it competes with the desktop audio engine
  that is the product's real differentiator.

### Risk to watch_together
- None by construction (fully separate infrastructure), assuming it never
  shares resources. The tradeoff is shifted entirely onto KUMA's operational
  load.

---

## Comparison summary

| Dimension | 1. Separate Cloud | 2. Shared Project | 3. Self-hosted |
| --- | --- | --- | --- |
| Realtime limits | Own project quota | **Shared/pooled quota** | Hardware-bound |
| Cost (rough) | ~USD 40–90/mo | ~USD 0–20/mo + overage risk | ~USD 10–60/mo + eng time |
| Cold starts | Warm DB/Realtime; Vercel fn cold starts | Same | Always-on; Fly scale-to-zero risk |
| Mobile reachability | Public HTTPS/WSS, easy | Same as 1 | Public domain/TLS you maintain |
| Operational burden | Low | Setup low, coupling high | **Highest** |
| Risk to watch_together | Low | **Highest** | None |

---

## Recommendation

**Choose Option 1: a separate Supabase project and a separate Vercel project,
with all objects in a `karaoke` schema (the plan's current default).**

It is the only cloud option that satisfies the amendment's independent
application / API namespace / isolated schema requirement *by boundary*
rather than by convention, keeps production watch_together untouched, gives
predictable dedicated Realtime capacity, and keeps mobile-data reachability
trivial via public HTTPS/WSS. Option 2's small cost saving is not worth shared
quota and production blast radius. Option 3 avoids vendor coupling but shifts
substantial, ongoing operations and scaling work onto a small team whose
priority is the desktop audio engine.

**This recommendation STILL REQUIRES EXPLICIT USER SIGN-OFF before any
Supabase or Vercel project is actually created or linked**, per Gate G1 in
[docs/PLAN.md](../PLAN.md) ("E01 isolation choice signed off") and ADR-0005.
This document is read-only analysis: no project, schema, migration, or
deployment has been created, and no production resource may be touched until
the user approves the choice.
