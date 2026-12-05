# Spec: Laravel YouTube search proxy for guests (T-G3)

User decision (2026-12-05, overriding the planner's host-only default):
guests may search YouTube themselves through the QR guest SPA, not just
the local MIDI catalog + paste-a-link. Because the YouTube Data API's
free quota is shared across the whole event (~100 `search.list` calls/
day total, not per device), the key must live only on the Laravel server
and guest usage must be rate-limited and cached hard.

Depends on T-L1 (host token middleware pattern — reuse its conventions)
and is used by T-G2 (guest request flow). Tier 2, PHP, after T-L1.

## Backend (`apps/backend-laravel`)

- Add `YOUTUBE_API_KEY` to `.env` (never committed; document the name
  only in `docs/RUNBOOK-event.md`, not the value).
- New endpoint `GET /api/sessions/{code}/youtube-search?q=` — **public**
  (guests call it with no host token), but:
  - Validate `q` is 2-100 characters.
  - Rate-limit to **5 requests/minute per IP** and **30 requests/minute
    per session code** (both limits apply; the per-session cap protects
    the shared daily quota even if many phones search at once).
  - Cache results server-side (Laravel cache, file or array driver is
    fine for a single event night) keyed by the lowercased, trimmed query
    string, for **10 minutes** — a repeat query from any guest within
    that window never calls the real API again.
  - Calls `https://www.googleapis.com/youtube/v3/search` with the same
    params `youtubeSearch.tsx` already uses (`part=snippet&type=video&
    videoEmbeddable=true&maxResults=10`), using the server's own
    `YOUTUBE_API_KEY` via `X-goog-api-key` header — never return the key
    itself to the client in any response.
  - On a quota-exceeded or API error, return a clear error the guest SPA
    can show in Thai (don't leak Google's raw error body).
- Track total calls made to the real API today (a simple counter, e.g.
  cache key `youtube_quota:<date>`) and refuse new (non-cached) searches
  once it crosses **80** for the day (leaving headroom under the ~100
  budget for the host's own desktop searches), returning a distinct
  "โควต้าค้นหาเต็มสำหรับวันนี้ ลองวางลิงก์ YouTube แทน" (today's search
  quota is full, try pasting a YouTube link instead) error.

## Frontend (`apps/user-panel`)

User decision (2026-12-05): local catalog search + paste-a-link stay the
**primary, default** flow. YouTube search is **not** a third option shown
up front — it only appears as a follow-up offer after a local search
comes back empty.

- The guest types a query against the local catalog as usual (debounced
  300ms, per `lan-hub.md` §C2).
- If the local search returns **zero results** for a query of 2+
  characters, show a prompt below the empty state: "ไม่เจอเพลงนี้ในคลัง
  ค้นหาด้วย YouTube ไหม?" (not found in the catalog — search YouTube
  instead?) with a button, rather than auto-firing a YouTube search.
- Only on that button press does the guest SPA call
  `GET /youtube-search?q=` with the same query text. This button itself
  is the "press to search" gate `unified-search.md`'s discipline already
  requires — no additional per-keystroke debounce logic needed here since
  it never fires until explicitly pressed.
- Paste-a-link stays available at all times regardless of search state
  (unchanged from T-G2's existing design).
- Show the quota-exhausted error distinctly from a plain "no results"
  message, and suggest pasting a link instead (matching the backend's
  error text).

## Acceptance

```
cd apps/backend-laravel && php artisan test
```
Cover: a cached repeat query does not call the real API twice (mock the
HTTP client and assert call count), the per-IP and per-session rate
limits both trigger their own 429, and the daily-quota cutover at 80
calls returns the distinct quota-full error without mutating the day's
counter further.

```
pnpm --filter user-panel test && pnpm --filter user-panel build
```
Cover: the search-on-Enter/button-only debounce, and that the
quota-exhausted error renders the "try pasting a link" suggestion.
