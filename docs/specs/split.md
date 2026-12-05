# Spec: mechanical module split (T-SPLIT)

No behaviour change. Goal: remove collision hotspots so Wave 1/2 tickets
don't all touch the same two files.

## `apps/desktop/src-tauri/src/player.rs` splits into:

- `catalog.rs`: `SongEntry`, `CachedFolder`, `CatalogCache`,
  `catalog_cache_path`, `read_catalog_cache`, `write_catalog_cache`,
  `scan_folder`, `list_songs`, `safe_name`, `song_path`.
- `tempo.rs`: `TempoMap`, `now_playing`.
- `audio.rs`: `Player`, `Command`, `Current`, `start`, `build`, the cpal
  thread / `Default for Player`, `sound_font`.
- `mod.rs`: the `#[tauri::command]` functions (`defaults`,
  `prepare_soundfont`, `play_song`, `stop_song`, `position`), re-exported
  under the same names so `lib.rs`'s `invoke_handler![...]` list needs no
  changes (`player::defaults`, `player::play_song`, etc. must still
  resolve).

Move each item's existing tests along with it (same `#[cfg(test)] mod
tests` pattern, split by which function they test).

## `apps/desktop/ui/src/App.tsx` splits into:

- `useQueue.ts`: queue state, `queueRef`, `updateQueue`, `next`,
  `reserve`, `reserveLink`, the `localStorage` queue persistence effect.
- `components/SongSearch.tsx`: the MIDI song list + search input (the
  `tab === "songs"` panel).
- `components/QueuePanel.tsx`: the `<aside><section className="queue">`
  block.
- `components/NowPlayingView.tsx`: the lyrics display, `LyricLine`,
  `YouTubeScreen` embed, fullscreen toggle, transport controls.

`App.tsx` keeps the top-level state wiring and composes these.

## Constraints

- No Tauri command is renamed (string names used by
  `invoke("...")` on the frontend must match exactly).
- Every Thai string stays byte-identical — this is a pure move, not a
  rewrite.
- CSS class names referenced by `App.css` selectors are preserved.

## Acceptance

```
cargo test -p kuma-desktop && npm --prefix apps/desktop/ui run build
```
