# Spec: Laravel LAN hub, guest SPA, QR/TV mode, admin (T-L1-3, T-G1-2, T-H1-2, T-A1-3)

Depends on the answer to Question 1 (venue network/hub) — this whole spec
assumes "yes, phones and the desktop can both reach mhee-dev directly."
If the answer is no, do not start this spec; a different (LAN-embedded-
server) design replaces it and needs a fresh planning pass first.

## §A Host token (T-L1, Tier 3, PHP, high risk — reviewed by a different
model then Opus)

Files: `apps/backend-laravel/{database/migrations/<new>,
app/Http/Middleware/EnsureHostToken.php, app/Http/Requests/*,
app/Http/Controllers/Api/*, routes/api.php, bootstrap/app.php,
tests/Feature/*}`.

- New migration: add nullable `host_token_hash` (string, 64 chars, a
  sha256 hex digest) to the `sessions` table.
- `POST /api/sessions` (session creation): generate
  `Str::random(48)`, store only `hash('sha256', $token)` in
  `host_token_hash`, and return the raw `host_token` in the response body
  **once** (it is never retrievable again after this response).
- New `EnsureHostToken` middleware:
  - Reads `Authorization: Bearer <token>` from the request.
  - Looks up the session by its join code (route param), compares
    `hash('sha256', $token)` against the stored hash using
    `hash_equals` (never `===`, to avoid a timing side-channel).
  - Returns 401 on a missing header, a missing session, or a mismatch.
  - On success, sets a request attribute (e.g. via `$request->attributes
    ->set('roles', ['host', 'admin'])`) that downstream authorization
    reads.
- Apply this middleware to `PATCH /requests/{id}` (and any other
  host/admin-only route). **Remove the `actor` validation rule entirely**
  from `UpdateRequestStatusRequest` — authority now comes only from the
  verified token's roles attribute, never from a client-supplied body
  field. A transition is permitted only if the roles attribute set by
  the middleware intersects the roles `RequestStateMachine` already
  requires for that transition (its existing `remote`/`admin`/`host`
  logic is otherwise unchanged).
- `SubmitSongRequestRequest`: when `media_source === 'youtube'`, require
  `pitch_adj === 0` (reject non-zero with a 422) and validate `song_id`
  matches `^[\w-]{11}$` (a YouTube video id).
- **Never log the raw token or its hash** in any log channel, exception
  report, or test output that gets persisted.

### Acceptance (§A)

```
cd apps/backend-laravel && php artisan test
```

Required adversarial tests, each asserting the specific HTTP status:
- No `Authorization` header -> 401.
- Wrong/garbage token -> 401.
- A valid token for a *different* session -> 401 (not 403 — don't leak
  which part failed).
- A request body containing an `actor` field is fully ignored (the
  transition is decided by the verified token's roles alone, not by
  whatever `actor` claims).
- `media_source: youtube` with `pitch_adj` != 0 -> 422.

After the worker reports, this ticket gets a second model's `--mode
read` review, then a short Opus pass, before being accepted — do not
skip either review step regardless of how clean the diff looks.

## §B Host sync endpoints (T-L2, Tier 2, PHP, after T-L1)

Same Laravel paths as §A, plus `config/` if rate limiting needs
configuration.

- `PUT /api/sessions/{code}/snapshot` (host token required). Body:
  `{ queue_version: int, now_playing: Item | null, queue: Item[] (max
  200 entries) }` where `Item = { request_id?: uuid, title: string,
  artist?: string, media_source: "midi" | "youtube", video_id?: string,
  song_key?: string, singer_name?: string, pitch_adj: int }`. Store as a
  JSON `snapshot` column plus a `snapshot_at` timestamp (new migration
  column on `sessions`, or a new table if that fits the existing schema
  better — check `library_items`'s existing pattern first).
- `GET /api/sessions/{code}/snapshot` — **public, no auth** (guests read
  this). Returns metadata only, matching the `Item` shape above exactly
  — **never** a filesystem path, folder name, or anything beyond
  `song_id` expressed as the opaque `"folder/id"` string.
- `GET /api/sessions/{code}/requests?status=Pending` (host token
  required).
- `PUT /api/sessions/{code}/library` (host token required). Body:
  `{ upload_id: uuid, chunk: int, total: int, items: [{song_id, title,
  artist}] (max 5000 items per chunk) }`. Upsert each item into
  `library_items` by `song_id` (already globally unique per the existing
  schema). After the final chunk (`chunk === total - 1` or equivalent),
  delete any `library_items` row not touched by this `upload_id` (track
  which `upload_id` last wrote each row, e.g. in a `metadata` JSON column
  or a new `last_upload_id` column — check what `library_items` already
  has before adding a column).
- `GET /api/sessions/{code}/library?q=&limit=30` — public. A `LIKE`
  match against `title` or `artist` (must work correctly against Thai
  text — add a test with Thai title/artist strings).
- Rate-limit guest-facing POST endpoints (song requests) to 20/minute
  per IP (Laravel's built-in throttle middleware is sufficient).

### Acceptance (§B)

```
php artisan test
```
Cover: snapshot PUT/GET round-trip, the `?status=` filter, chunked
library upload across 2+ chunks ending in a correct delete-of-stale-rows,
library search including at least one Thai-text case, and the guest POST
rate limit actually triggering a 429 on the 21st request within a minute.

## §C Guest SPA — queue view + cover art (T-G1, Tier 1, TS)

New files under `apps/user-panel/src/**` and `apps/user-panel/index.html`
(scaffolded by T0-DEPS as Vite + React + TS + vitest).

- Hash route `#/j/:code`.
- Poll `GET /api/sessions/{code}/snapshot` every 3 seconds; pause
  polling while `document.hidden` is true (resume on visibility change).
- Render Now Playing plus the upcoming queue. Each item shows cover art:
  - YouTube items: `https://i.ytimg.com/vi/<video_id>/mqdefault.jpg`,
    with an `onerror` fallback to the generated art below (the thumbnail
    URL can 404 for some videos).
  - MIDI items: a client-side-generated SVG, exposed as a reusable
    function `coverArt(songId: string, title: string, key: string):
    string` (returns a `data:image/svg+xml` URI):
    - Background: a linear gradient whose hue is derived from an FNV-1a
      hash of `songId` (so the same song always gets the same color,
      with no network round-trip or stored image).
    - The title's **first grapheme cluster** rendered large, using
      `Intl.Segmenter('th', { granularity: 'grapheme' })` so a Thai base
      consonant plus its vowel/tone marks stay together as one visual
      unit instead of splitting on `title[0]`.
    - A small "MIDI" badge and the (already-transposed, if applicable)
      key text in a corner.
  - No image files are written to disk and nothing is uploaded anywhere
    (guardrail 3 — metadata only).
- Thai-language UI, mobile-first layout (this is viewed on a phone).
- Show an "ออฟไลน์" (offline) banner once 3 consecutive polls have
  failed.

### Acceptance (§C)

```
pnpm --filter user-panel test && pnpm --filter user-panel build
```
Vitest must cover: `coverArt()` is deterministic (same input -> same
output, snapshot-testable), the Thai first-grapheme-cluster extraction
(e.g. a title starting with a consonant+vowel+tone-mark combination
extracts as one cluster, not one byte/codepoint), and the snapshot
response type parsing. The real API can be mocked until §D/T-L2 lands —
note in your report which parts are mocked.

## §C2 Guest request flow (T-G2, Tier 1, TS, after T-G1 and T-L2)

Files: `apps/user-panel/src/**` (extends T-G1's work).

- A singer-name field, persisted in `localStorage` (not sent anywhere
  until a request is submitted).
- A debounced (300ms) search against `GET /library?q=`, or a pasted
  YouTube link (reuse `youtubeId()` from
  `apps/desktop/ui/src/youtube.tsx` — copy the function, don't import
  across the two separate frontend packages).
- A MIDI pitch control, range -6..+6, exactly as `docs/specs/pitch.md`
  describes for the desktop UI, but **hidden entirely** when the picked
  item is a YouTube result/link.
- Idempotency key: generated **once per submit attempt** using
  `crypto.getRandomValues()` (not `crypto.randomUUID()` — guest phones on
  a plain `http://` LAN page are not a secure context, so
  `randomUUID` is unavailable; build an equivalent-strength random string
  from `getRandomValues` output). Kept and reused for retries of the
  *same* attempt until the server returns 200/201, so a flaky network
  retry never double-submits.
- "คำขอของฉัน" (my requests) section: poll `GET /requests` and filter
  client-side to the idempotency keys this device has itself submitted
  (stored locally), showing each one's current status.

### Acceptance (§C2)

```
pnpm --filter user-panel test && pnpm --filter user-panel build
```
Cover: the idempotency-key fallback path (simulate no
`crypto.randomUUID`), the YouTube link parser, and that the pitch control
genuinely does not render for a YouTube-sourced request.

## §D Desktop sync client (T-H1, Tier 2, TS, after T-L2)

Files: `apps/desktop/ui/src/sync/*.ts` (new directory),
`components/SettingsPanel.tsx`, `useQueue.ts` (only the hook integration
points — don't restructure the queue model itself).

- Settings fields: `backendUrl`, `guestBaseUrl`, a "สร้างรอบ" (create
  session) button that calls `POST /api/sessions` and stores the
  returned `joinCode` + `hostToken` (localStorage), and an "อัปโหลด
  รายชื่อเพลง" (upload song list) button that chunks the local catalog
  (from `list_songs`) into <=5000-item `PUT /library` calls per
  `docs/specs/lan-hub.md` §B.
- A sync loop, every 2 seconds:
  1. `GET /requests?status=Pending`.
  2. Resolve each: for a MIDI request, look up `folder/id` in the local
     catalog; if not found, `PATCH` it to `Cancelled` immediately with a
     reason. For a YouTube request, resolve by its video id (no lookup
     needed).
  3. Append resolved requests to the local queue (`useQueue.ts`'s
     existing model) carrying `requestId`, `singer_name`, and `pitch`.
  4. `PATCH` the request to `Accepted` then `Queued`, including
     `expected_queue_version` each time; on a 409 (version conflict),
     refetch the session and retry once before giving up on that
     request.
  5. On actually starting playback: `PATCH` to `Preparing`, `Ready`,
     `Playing` in sequence; on natural completion `Completed`; on a
     playback error `Failed`.
- Push the session snapshot (`PUT /snapshot`) 500ms after any queue or
  now-playing change (debounced — don't push on every intermediate
  state), and unconditionally every 15 seconds as a heartbeat even with
  no change.
- All HTTP calls go through `@tauri-apps/plugin-http` (installed in
  T0-DEPS), never raw `fetch`, so the allow-list in `capabilities/
  default.json` actually applies.
- Any network error updates a visible "ออฟไลน์ – คิวในเครื่องเล่นต่อได้"
  (offline - the local queue keeps playing) badge and otherwise changes
  nothing — a sync failure must never block or pause local playback.

### Acceptance (§D)

```
npm --prefix apps/desktop/ui run build
```
Add vitest coverage for the sync loop's pure logic (request resolution,
version-conflict retry) only if T0-DEPS set up a test runner for the
desktop UI package; otherwise keep this module's logic in small pure
functions and note in your report that tests are deferred to a follow-up
ticket.

### Constraints

- The host token lives only in `localStorage`; never log it, never
  include it in a Tauri event payload that might be logged.

## §E QR code + TV mode (T-H2, Tier 1, TS, after T-H1)

Files: `apps/desktop/ui/src/components/TvOverlay.tsx` (new), `App.css`,
`NowPlayingView.tsx`.

- A fullscreen overlay (toggled by a dedicated key, e.g. "Q", independent
  of the existing fullscreen toggle) showing a QR code (use the
  `qrcode.react` package added in T0-DEPS) encoding
  `${guestBaseUrl}#/j/${joinCode}`, the join code itself in large text,
  and the next 3 queue items with their singer names.
- `guestBaseUrl` must be editable in settings (not hardcoded) so the
  host can switch between the LAN URL and the Cloudflare Tunnel's URL
  once the user opens the tunnel for the event.

### Acceptance

```
npm --prefix apps/desktop/ui run build
```

## §F Admin (T-A1/T-A2/T-A3, P2 — lower priority, do after the critical
path above is green)

- **T-A1** (Laravel, PHP): `POST /api/sessions/{code}/commands` (host
  token required). Body: `{ type: "skip" | "remove" | "move",
  request_id?: uuid, to_index?: int, expected_queue_version: int }`,
  stored in a new `host_commands` table. `GET
  /api/sessions/{code}/commands?after=<id>` (host token) and `POST
  .../commands/{id}/ack`. Acceptance: `php artisan test`.
- **T-A2** (TS, after T-A1): admin route `#/admin/:code` inside the same
  guest SPA (`apps/user-panel/src/admin/**`), reading its token from
  `location.hash` *after* a second `#` (so it never appears in a normal
  URL bar history entry or gets sent in a `Referer` header) — e.g.
  `#/admin/ABCD#<token>`. The desktop only shows this admin QR code
  inside a host-only settings dialog, never on the public TV overlay.
  Acceptance: `pnpm --filter user-panel build`.
- **T-A3** (TS, after T-A1 and T-H1): the desktop sync client (`apps/
  desktop/ui/src/sync/*`) polls and applies admin commands the same way
  it polls Pending requests. Acceptance: `npm --prefix apps/desktop/ui
  run build`.
