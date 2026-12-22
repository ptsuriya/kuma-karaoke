# KUMA in the browser

KUMA can run as a page in the host's own Chrome, with the desktop app behind it as the sound engine.

## Why

- WebKit (the desktop app's window on a Mac) gives silence for YouTube audio that is routed through Web Audio, so key change and vocal cut cannot work there.
- The separate Chrome that the app drives over DevTools (`docs/PLAN-youtube-chrome.md`) stops getting clip data about a minute in: the player reports `ump.spsrejectfailure`. The cause inside our setup is not known, and we do not try to get around it.
- An ordinary Chrome with the KUMA Key extension played the same clip in full with the key changed.

## How it fits together

| Part | Where |
| --- | --- |
| Console and TV window (`?view=stage`) | Two pages of the host's Chrome, served from `http://localhost:9527` |
| MIDI engine, library, SoundFonts | The desktop app, `src-tauri` |
| Commands and events | WebSocket on `127.0.0.1:9528`, `src-tauri/src/web.rs` and `ui/src/web/bridge.ts` |
| Clip key, EQ, vocal cut | KUMA Key extension, `ui/src/web/kumaKey.ts` |
| Console to TV messages | `BroadcastChannel` |

`bridge.ts` stands in for Tauri, so the rest of the UI is the same code in both forms.

- **Access.** The WebSocket accepts only pages from the app's own origin. Settings are handed over once when switching, in a file only the user can read, which is deleted as it is read.
- **One console.** The newest console tab takes a Web Lock and the older one steps aside, so the queue never runs twice.
- **Reload.** The app remembers the MIDI song that sounds (`now_playing`) and the page remembers the clip, so a closed or reloaded page carries on.
- **Hidden page.** Timers tick in a worker (`web/timers.ts`), because Chrome slows those of a covered page to one a minute.
- **Next clip.** While a song plays, the clip after it is loaded behind the stage, muted and stopped at its first picture, and is moved onto the stage when its turn comes (`prepareClip` in `youtube.tsx`).
- **First click.** Chrome plays a clip's sound only on a page that was clicked, so the page asks for one click when needed.

## Limits

- KUMA Key 1.2.0 changes key and cuts vocals left-right. AI vocal removal needs 1.4.0.
- Clip EQ has the extension's five bands (three before 1.3); the ten sliders are averaged onto them.

## Switching

Settings, "ย้าย KUMA ไปเปิดใน Chrome". The app's small window has the way back. For testing beside an installed copy: `KUMA_WEB=1 KUMA_HIDDEN=1 KUMA_PORT=9627 KUMA_DATA_DIR=<empty folder>`.
