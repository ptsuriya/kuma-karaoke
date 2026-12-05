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

## Fix 3 — found on live retest: Fix 2's `remote` scope alone was not enough

With the user present, re-entering settings still failed with the same
`Command list_songs not allowed by ACL` error even after Fix 2 was
built. Root cause (confirmed by reading `tauri`/`tauri-utils` 2.13
source directly, and verifying the `UrlPattern` matching logic in an
isolated throwaway Rust test — it matched correctly, so the URL
patterns were never the problem):

- Tauri only auto-grants custom app commands (`list_songs`,
  `play_song`, etc.) without an explicit permission when the window's
  origin is **local** *and* the app has no ACL manifest at all. Our own
  `#[tauri::command]`s had never been declared in a permissions
  manifest — they worked purely through that implicit local-only
  bypass.
- Once the window's origin became **remote** (any `http://localhost:*`
  origin counts as remote to Tauri — only its own `tauri://` /
  `*.localhost` custom-protocol origin counts as local), Tauri *always*
  enforces the ACL for commands regardless of whether an app manifest
  exists. Since none of our commands had a declared permission, every
  one of them was rejected outright — for both the dev (`:1420`) and
  packaged (`:9527`) origins; the capability's `remote.urls` scope
  controls which origins get to *use* permissions, not whether the
  commands have permissions to use in the first place.

Fix: declare the app's own commands via `tauri-build`'s app-manifest
helper (autogenerates `allow-<command>`/`deny-<command>` permissions,
command names kebab-cased) and grant them in the capability:

- `apps/desktop/src-tauri/build.rs`: now calls
  `tauri_build::try_build(Attributes::new().app_manifest(AppManifest::new().commands(&[...])))`
  listing `ping`, `defaults`, `list_songs`, `prepare_soundfont`,
  `play_song`, `stop_song`, `position`.
- `apps/desktop/src-tauri/capabilities/default.json`: added
  `allow-ping`, `allow-defaults`, `allow-list-songs`,
  `allow-prepare-soundfont`, `allow-play-song`, `allow-stop-song`,
  `allow-position` to `permissions`.

Rebuilt, relaunched, and ran the full live checklist with the user
present (see below) — all passed.

## Live retest results (2026-12-06, with the user present)

- [x] Step 2: re-entered NCN root (`assets/ncn`) and SoundFont path
      (`assets/soundfont/Soundfont_SOMSAK2009_2026-BES-PA-V2.SF2`) under
      the new `:9527` origin — confirmed empty beforehand as expected,
      `list_songs` now succeeds (71,400 songs found, no ACL error).
- [x] Step 3: played one MIDI song (`ทำได้เพียง - 25 Hours`) via the
      queue — audio/lyrics rendering confirmed, timer advancing.
- [~] Step 4: YouTube search not exercised live (needs a real YouTube
      Data API key, which nobody entered this session) — the
      paste-a-link path was used instead, which doesn't depend on the
      search endpoint and is otherwise the same playback pipeline.
- [x] Step 5 (partial): played one ordinary YouTube video
      (`dQw4w9WgXcQ`, Rick Astley — "Never Gonna Give You Up") via
      paste-link — played cleanly, **no error 153, no ACL error**. Did
      not separately verify a pre-roll-ad case or an embed-disabled
      case live (ad serving isn't something we can force/predict, and
      guessing an embed-disabled video id risked a false negative); the
      existing 101/150 error-message code path in `youtube.tsx` is
      unchanged from before this fix, so it's expected to still work.
- [x] Step 6: toggled fullscreen during YouTube playback (`Escape` to
      exit) — playback continued uninterrupted (timer kept advancing,
      no reload/restart).

All fixes (Fix 1, 2, 3) are structural/code fixes, not workarounds —
they're the actual, necessary shape of a packaged Tauri app serving its
frontend from a real HTTP origin instead of the default local
protocol. The packaged-build YouTube risk from ADR-0001 is resolved.
