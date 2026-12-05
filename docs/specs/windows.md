# Spec: three separate screens (T-W1)

User correction (2026-12-05) to the planner's "single window + fullscreen
TV-mode toggle" default: the event needs **three actual screens running
at once**, not one window time-multiplexed by a key toggle — e.g. a TV
output (audience-facing, lyrics + video + queue), a host control screen
(song search/queue/pitch/transitions), and an admin screen (moderation,
YouTube-quota status). Supersedes the "TV display" bullet in
`PLAN-event.md` §2 and T-H2's single-window assumption.

Tier 2, TS+Rust (window creation is Rust/Tauri, each window's content is
the existing React UI routed differently). Depends on T-SPLIT (component
split) and T-H2 (TV overlay component itself, reused here rather than
rebuilt). Files: `apps/desktop/src-tauri/src/lib.rs` (window creation),
`apps/desktop/src-tauri/tauri.conf.json` and/or `capabilities/*.json`
(one capability entry per window), `apps/desktop/ui/src/{main.tsx,
App.tsx}` (route by window label), `apps/desktop/ui/src/windows/
{TvWindow,HostWindow,AdminWindow}.tsx` (new).

## Design

- Three Tauri windows, each with its own `label`: `"tv"`, `"host"`,
  `"admin"`. Created at startup (or on first launch of each from a
  "เปิดหน้าจอ" menu if the venue only has one monitor connected at a
  time — don't force all three to exist if the OS only reports one
  display, but don't block creating them either).
- All three load the **same built frontend bundle**; which component
  tree renders is decided by reading the window's own label via
  `getCurrentWindow().label` in `main.tsx` and routing to
  `TvWindow` / `HostWindow` / `AdminWindow` accordingly. This avoids
  building three separate frontend packages.
- `TvWindow`: audience-facing. Lyrics + video (existing
  `NowPlayingView`), the QR/join-code overlay and next-3-songs strip
  (T-H2's existing `TvOverlay` component, now always-on here rather than
  a toggle), **no interactive controls** — nothing the audience could
  accidentally click should do anything destructive; treat every click
  target here as display-only.
- `HostWindow`: today's main app — unified search, queue, pitch,
  transition settings, play/stop transport. This is what today's single
  `App.tsx` already is; it becomes the `host` window's content.
- `AdminWindow`: new. Shows:
  - The live queue with skip/remove/reorder controls (T-A2/T-A3's
    existing admin-command design, now as a first-class desktop window
    instead of only a phone route).
  - **A YouTube search-quota banner**: calls a new Laravel endpoint
    `GET /api/sessions/{code}/youtube-quota` (host token required,
    `youtube-proxy.md`'s backend adds this) returning `{ used_today:
    int, cap: int }`. Render a visible banner (not just a number buried
    in a settings page) that turns amber past 60/80 and red past 75/80,
    so it's noticeable at a glance during the event, not something
    the host has to go looking for.
  - **A quick API-key switch control**: a text input + "สลับ key" (switch
    key) button that calls a new command on the desktop side (or, if the
    key only lives server-side per `youtube-proxy.md`, a Laravel endpoint
    `PUT /api/sessions/{code}/youtube-key` — host-token-only — that
    swaps which `.env`-configured key the server proxy uses next, from a
    small pre-configured list rather than accepting arbitrary key text
    over the network. Pick whichever of these two designs matches where
    `YOUTUBE_API_KEY` actually ends up living once T-G3 lands — note the
    choice in your ticket report rather than guessing silently).

## Constraints

- Each window gets its own Tauri capability scope appropriate to what it
  needs — the TV window in particular should not have the `http:default`
  permission needed for Laravel sync, since it never calls that API
  directly (it receives data via the same in-process state the host
  window already has, or via a Tauri event, not its own HTTP calls).
- Don't duplicate playback/queue state three times — one source of truth
  (the existing Rust `Player` state + `useQueue` hook data) is pushed to
  all three windows via Tauri's existing event system
  (`"deck-switched"` from `engine-transitions.md`, plus new events for
  queue/admin changes), not polled independently by each window.
- If only one physical display is connected, all three windows still
  exist (as separate OS windows the user can drag between monitors when
  more are plugged in) — don't make window count conditional on display
  count.

## Acceptance

```
cargo test -p kuma-desktop && npm --prefix apps/desktop/ui run build
```
Manual check (orchestrator + user, not a worker): launch with 3 monitors
connected (or 3 virtual displays), confirm each window shows the right
content and the audience-facing TV window has no clickable controls that
affect playback.
