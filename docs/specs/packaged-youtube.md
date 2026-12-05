# Spec: packaged-build YouTube verification (T-PKG-YT, T-PKG-FIX)

This is the single highest-risk open item per ADR-0001: YouTube IFrame
embed behavior has only ever been seen under `tauri dev` (devUrl
`http://localhost:1420`). A packaged build serves the frontend from the
`tauri://localhost` custom-protocol origin instead, which may behave
differently for an embedded, ad-serving, origin-checking third-party
player.

**This must be done by the orchestrator building + the user watching
[USER] — not dispatched to a worker.** Do it on the actual event machine
(see Question 2's answer for which OS).

## Checklist

1. `npm --prefix apps/desktop/ui run tauri build` (or the Windows
   equivalent if the event machine is Windows) completes and the
   packaged app launches.
2. Confirm whether `defaults()`'s env-var paths load automatically, or
   the NCN root / SoundFont path must be re-entered — **note that
   `localStorage` starts completely empty under the packaged origin**
   (it's a different origin than the dev server), so the YouTube API key
   entered earlier during dev-mode testing will NOT carry over. Re-enter
   it.
3. Play one MIDI song — confirm audio and synced lyrics work.
4. Run a YouTube search (confirms the Data API key re-entry worked and
   the app can still reach googleapis.com from the packaged build).
5. Play three different YouTube videos, chosen to cover different cases:
   - An ordinary music video (baseline — should just work).
   - A video known to show a pre-roll ad (confirms `autoplay: 1` and ads
     coexist without a stuck/blank player).
   - A video with embedding disabled by its owner (expect the existing
     error handling in `youtube.tsx`'s `onError` to show the Thai
     "เจ้าของคลิปไม่อนุญาตให้เล่นนอก YouTube" message for error codes 101/150
     — confirm this still fires correctly from the packaged origin).
6. Toggle fullscreen while a YouTube video is playing; confirm it keeps
   playing (not reloaded/restarted).

Record: the OS and version tested on, the webview engine and its version
(WKWebView version on macOS / WebView2 version on Windows), and the
outcome of each of the 6 steps above, in `docs/phase0/
packaged-youtube.md` (create it — table or plain prose is fine, just be
concrete about pass/fail per step).

## If step 5 fails with a player-configuration or referrer-type error (not 101/150), or the player stays blank/never loads

Dispatch a follow-up ticket, T-PKG-FIX (Tier 1, Rust+TS):
- Add the `tauri-plugin-localhost` crate (orchestrator installs it — new
  crate, not in sandbox reach) to serve the frontend over a real
  `http://localhost:<port>` origin instead of `tauri://localhost`.
- Point the Tauri window's URL at that local server instead of the
  bundled `tauri://` asset protocol.
- Set `playerVars.origin` in `youtube.tsx`'s `YouTubeScreen` component to
  that same `http://localhost:<port>` origin (the YouTube IFrame API
  uses this for postMessage origin validation).
- Re-run this same checklist against the fixed build before accepting.

## Acceptance

A completed `docs/phase0/packaged-youtube.md` with all 6 steps recorded,
either all passing, or (if any failed) T-PKG-FIX dispatched and its own
re-run of this checklist passing.
