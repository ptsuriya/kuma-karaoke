# T-PKG-YT / T-PKG-FIX result log

Machine: macOS (Darwin 27.2.0), arm64. Tested on the orchestrator's dev
machine, not yet on the actual event machine (see PLAN-event.md Question 2).
Webview: WKWebView (bundled with this macOS version).

## Step 1 — build + launch

`tauri build -c '{"build":{"beforeBuildCommand":""}}'` from
`apps/desktop/src-tauri` — pass. Bundle produced at
`target/release/bundle/macos/kuma-desktop.app`.

## Found: step 5 failed on first run — error 153

Pasting a YouTube link and reserving it produced player error 153
(origin/referrer validation failure), not a 101/150 "embedding disabled"
error. Root cause confirmed: the packaged build served the frontend from
the `tauri://localhost` custom-protocol origin, which the YouTube IFrame
API's origin check rejects.

### Fix 1 — T-PKG-FIX: serve over real `http://localhost`

- Added `tauri-plugin-localhost` (v2.4.0).
- `apps/desktop/src-tauri/src/lib.rs`: in release builds only
  (`#[cfg(not(debug_assertions))]`), registers the plugin on port 9527 and
  creates the `"main"` window pointed at `http://localhost:9527` instead of
  the bundled asset protocol. Dev builds are unaffected (still
  `http://localhost:1420` via Vite).
- `apps/desktop/src-tauri/tauri.conf.json`: `app.windows` emptied (window is
  now created programmatically in `setup()`).
- `apps/desktop/ui/src/youtube.tsx`: `playerVars.origin` now set to
  `window.location.origin` dynamically instead of being unset, so the
  IFrame API's postMessage validation has a real origin to check against
  in both dev and packaged builds.

Rebuilt and retested: error 153 did not recur. A new, different error
surfaced instead (below) — confirms the origin fix itself worked.

### Fix 2 — found during retest: Tauri capability ACL blocked custom commands

After Fix 1, reserving a YouTube link failed with `เล่น ... ไม่ได้: Command
stop_song not allowed by ACL`. Root cause: Tauri v2 capabilities restrict
commands to the window's **origin**, and loading the window from an
`External` `http://localhost:9527` URL (rather than the bundled local
app origin) made the webview count as a "remote" origin, which
`capabilities/default.json` didn't grant.

Fix: added a `remote` scope to the capability —
```json
"remote": { "urls": ["http://localhost:1420", "http://localhost:9527"] }
```
in `apps/desktop/src-tauri/capabilities/default.json`. Rebuilt — build
and `cargo test -p kuma-desktop` pass.

## Status at time of writing

- [x] Step 1: build + launch — pass.
- [ ] Step 2: re-enter NCN root / SoundFont path (confirmed empty under
      this new origin, as expected — same-origin localStorage reasoning
      holds, this is a third distinct origin from both `tauri://` and the
      old `:1420` dev origin).
- [ ] Step 3: play one MIDI song.
- [ ] Step 4: YouTube search.
- [ ] Step 5: play 3 YouTube videos (ordinary / pre-roll ad / embed-disabled).
- [ ] Step 6: fullscreen toggle during YouTube playback.

Steps 2-6 are **blocked on live interactive testing**, not on anything
left to fix in code: this session's background (non-interactive)
automation can click buttons and switch tabs in the packaged app, but
cannot type into its React-controlled text fields (a known limitation —
raw background keystrokes don't reach the webview's input state here).
Typing requires foreground ("full-screen") control, which needs the
user present to approve. Picking this back up needs the user at the
machine to grant that once, then steps 2-6 can be finished in one pass.

Both fixes (localhost-plugin origin + capability remote scope) are
committed in isolation from everything else so they can be reviewed and
tested independently of the rest of the session's work.
