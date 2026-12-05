# Spec: unified MIDI + YouTube search (T-U1)

Replaces the two separate "เพลง" / "YouTube" tabs with one search
experience. Files: `apps/desktop/ui/src/components/SongSearch.tsx` (the
post-T-SPLIT home of the local search UI — if T-SPLIT hasn't landed yet,
work in `App.tsx`'s equivalent section and `youtubeSearch.tsx` directly,
note this in your report), `apps/desktop/ui/src/youtubeSearch.tsx`,
`App.css`.

## Behavior

One search input, not two.

**Local (MIDI) results:**
- Update on every keystroke, using React's `useDeferredValue` so typing
  stays responsive against a 71k+/77k+ song catalog.
- Match against a precomputed lowercase `"${id} ${title} ${artist}"`
  string per song (Thai text compared as-is, no transliteration).
- Cap displayed results at 200.

**YouTube results:**
- Only fetched on pressing Enter or a "ค้นหาใน YouTube ด้วย" (also search
  YouTube) button — never per keystroke (the Data API costs ~100 quota
  units per search.list call against a ~10,000/day default quota, i.e.
  roughly 100 searches/day).
- Only runs for queries of 2+ characters.
- Cache results in memory, keyed by the trimmed query string, for 10
  minutes — a repeat search for the same text within that window reuses
  the cached results instead of hitting the API again.
- Quota-exceeded or invalid-key errors are shown as Thai status text (re-
  use the existing error-message pattern in `youtubeSearch.tsx`'s
  `search()` function).

## Layout

Results render in two sections under the one input: "เพลงในเครื่อง" (local
songs) first, then "YouTube" below, each item showing a small source
badge. Selecting any result (local or YouTube) calls the existing
`reserve()` function from `useQueue.ts` (or `App.tsx` if T-SPLIT hasn't
landed) exactly as today's two separate tabs already do — don't change
`reserve()`'s shape.

Remove the separate "YouTube" tab/nav entry. The "วางลิงก์" (paste link)
flow for a direct YouTube URL must keep working exactly as today (same
`youtubeId()` parsing, same reserve-by-link behavior) — it can live as a
small secondary control near the unified search box rather than its own
tab.

## Constraints

- The YouTube Data API key input/storage (localStorage, as discussed and
  confirmed working with the user) is unchanged — do not move it to
  `.env` or any build-time mechanism.
- No change to how `reserve()`, `play()`, or the queue model work.

## Acceptance

```
npm --prefix apps/desktop/ui run build
```
