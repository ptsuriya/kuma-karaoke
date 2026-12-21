# Plan: play YouTube through Chrome on the Mac (key, EQ, vocal cut)

Date: 2026-12-21. Status: plan, not started.

## Why

On the Mac, the app runs YouTube inside Apple's WebKit. WebKit hands the
app's audio graph silence for YouTube clips (docs/ISSUES.md #7), so key,
EQ and vocal cut are disabled there. Chrome does give real samples:
watch_together's "KUMA Key" extension shifts the key inside the
`youtube-nocookie` embed frame, and this app's own Windows build does the
same in WebView2 (Chromium) by injecting `youtube-embed.js` and
`worklet-shim.js` into every frame (`initialization_script_for_all_frames`,
apps/desktop/src-tauri/src/lib.rs).

So the audio code already exists and works in Chromium. What the Mac lacks
is a Chromium to run it in.

## Approach: a Chrome window for YouTube, driven over DevTools

The app starts the user's installed Google Chrome (159 is on this Mac) as a
separate window: no tabs, no address bar, its own profile. The app controls
it over the Chrome DevTools Protocol (CDP) and injects the same scripts the
Windows build already uses.

- **No extension.** Branded Chrome dropped `--load-extension` (Chrome 137+).
  Instead, CDP `Target.setAutoAttach` with `flatten` attaches to the YouTube
  iframe, and `Page.addScriptToEvaluateOnNewDocument` injects
  `youtube-embed.js` and `worklet-shim.js` into it. The scripts run in the
  frame's own origin, as they do in WebView2, so the audio is not silent.
- **Launch flags:**
  - `--user-data-dir=~/Library/Application Support/com.shoji.kuma-desktop/chrome-stage`
    (CDP requires a non-default profile since Chrome 136, and it keeps the
    user's own Chrome untouched)
  - `--remote-debugging-port=0`, then read `DevToolsActivePort` for the port
  - `--app=http://127.0.0.1:<port>/yt-stage.html`, `--no-first-run`,
    `--no-default-browser-check`, `--autoplay-policy=no-user-gesture-required`
  - `--window-position` / `--window-size` set to the TV screen's frame
- **Stage page `yt-stage.html`.** A small page the app serves on 127.0.0.1
  (a tiny HTTP server in Rust). The YouTube embed needs an http(s) origin and
  referrer; a `tauri://` origin gets error 153. The page holds:
  - the official IFrame API player (guardrail 4: no ad skipping)
  - the overlays the TV shows over clips: now playing, up next, join QR
- **Control and events over CDP.** No extra socket.
  - The app sends commands with `Runtime.evaluate`: load, play, pause, seek,
    volume, key, EQ, vocal cut, tempo, overlays.
  - The page reports back through `Runtime.addBinding`: ready, playing, time,
    ended, error, ad.
  - The Rust side is one websocket client (`tokio-tungstenite`) in a new
    `chrome_stage` module.
- **Sound.** Chrome plays to the default output device, the same speakers as
  the app's MIDI. Volume, loudness levelling and the limiter for clips run in
  the injected chain, as on Windows.
- **The TV switches windows.**
  - When a clip starts, the app raises the Chrome window, fullscreen on the TV
    (CDP `Browser.setWindowBounds`).
  - When a MIDI song starts, the app's own stage window comes back to the
    front.
  - The host keeps typing in the app; the Chrome window never needs keyboard
    focus.
- **Fallback.** No Chrome, Chrome fails to start, or CDP drops: the clip plays
  in the app's WebKit player as today, with key and EQ off and a status line
  that says why. A setting turns the Chrome path on or off.

### Options rejected

- **Embed Chromium (CEF) in the app.** Months of work and a 200 MB+ app.
- **Bundle "Chrome for Testing".** About 150 MB more to ship, plus updates to
  manage. The installed Chrome is enough.
- **Install the KUMA Key extension by hand in a Chrome profile.** It works,
  but it is a manual step on every machine, the extension's protocol talks to
  the watch_together page rather than this app, and guardrail 1 forbids
  building inside watch_together.
- **Capture system audio with ScreenCaptureKit and process it natively.**
  Capture records what the clip already plays. Muting the clip to avoid
  hearing it twice also mutes the capture.

## Phases

| # | Work | Done when | Rough size |
|---|---|---|---|
| 0 | **Spike (go/no-go).** Start Chrome by hand with remote debugging and a test page that embeds one karaoke clip. From a Node or Python script, inject `youtube-embed.js` + `worklet-shim.js` into the iframe and ask for +2 keys. | You hear the clip two semitones up on the Mac speakers, with no CSP or worklet errors. | 2–3 h |
| 1 | **`chrome_stage` in Rust.** Find Chrome, make the profile, launch with the flags, read the port, connect over CDP, auto-attach to iframes, inject the scripts. Restart Chrome if it closes. | `cargo test` for the pieces that need no Chrome (flags, port file, message framing); a manual check that it launches and attaches. | 1 day |
| 2 | **`yt-stage.html` + protocol.** Local HTTP server, player page, the commands and events above, overlays. | A clip plays and the app reads time and ended; key, EQ and vocal cut change the sound. | 1 day |
| 3 | **App integration.** The YouTube path uses the Chrome stage when it is on. Window switching between MIDI and clips on the TV. Mixer and key buttons enabled on the Mac when Chrome is active. Guest and admin controls (pause, guide off, end) reach the clip. | A mixed queue (MIDI → clip → MIDI) plays through on the TV with crossfade, and key works on the clip. | 1 day |
| 4 | **Setting, status, fallback.** "Play YouTube through Chrome" toggle, a status chip (Chrome ready / not found / reconnecting), automatic fallback to WebKit. | Pulling Chrome mid-song falls back without stopping the queue. | 0.5 day |
| 5 | **Rehearsal checklist.** Add to docs/RUNBOOK-event.md: key ±, EQ presets, vocal cut, ads, a long clip, display switching, sleep/wake. | Checked on the real TV and speakers. | 0.5 day |

Total: about 4 working days after the spike.

## Risks

- **Not before the 25 Dec event.** Four days of build plus rehearsal does not
  fit before 25 Dec. Recommendation: run the phase 0 spike now, since it
  costs little and answers the main question, and keep the event on today's
  setup (clips at their original key, MIDI for key changes). Build phases
  1–5 after the event.
- **Chrome updates** can change CDP or autoplay behaviour. The profile is our
  own and the fallback keeps the show running.
- **Window focus and fullscreen on macOS** when switching between two apps on
  the TV is the fiddliest part. It is tested in phase 3 before anything else
  there.
- **Ads** play as YouTube decides. The injected chain must leave ad audio at
  a normal level (Windows checklist item "ระหว่างโฆษณา เสียงปกติ").
- **Two audio outputs** (app and Chrome) on one device can differ in loudness.
  Levelling runs in both. Check on the real speakers.
