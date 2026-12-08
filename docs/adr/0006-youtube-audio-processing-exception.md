# ADR-0006: Scoped guardrail-4 exception for YouTube audio processing (vocal cut / EQ)

## Status

Accepted — user approved 2026-12-06 ("เอาเลย" in answer to the clarifying question
on relaxing guardrail 4 for this feature).

## Context

User asked for vocal removal and a 5-band EQ/mixer to also work on YouTube
playback, matching `watch_together`'s `extension/content.js` ("KUMA Karaoke
Key"). AGENTS.md guardrail 4 reads: "YouTube. Official IFrame API only. No ad
skipping/blocking, no restriction bypass." The official IFrame Player API
exposes no raw-audio access, so vocal cut/EQ on YouTube audio is impossible
without reaching into the embed frame's own page — which is what
`watch_together`'s browser-extension content script does (it is a Chrome
extension content script matching `youtube-nocookie.com/embed/*`,
`all_frames: true`, not something available inside a plain IFrame-API embed).

Verified this is reachable without a browser extension: Tauri 2.13's
`WebviewBuilder::initialization_script_for_all_frames` (wrapping
`wry::WebViewBuilder::with_initialization_script_for_main_only(js, false)`,
which on macOS sets `WKUserScript.forMainFrameOnly = false`) injects a script
into every frame of our own webview, including the cross-origin YouTube
embed iframe — the same reach a content script gets, with no extension host
needed.

## Decision

- Guardrail 4's "Official IFrame API only" is relaxed **only** for audio
  processing (vocal cut, 5-band EQ, and — if a later spike confirms
  WebGPU/onnxruntime-web work inside this WKWebView — AI vocal separation).
  Everything else in guardrail 4 is unchanged: **no ad skipping/blocking, no
  restriction bypass, no fake gapless claims.**
- The injected script runs only inside frames whose origin is
  `youtube.com`/`youtube-nocookie.com` embeds (checked by the script itself,
  mirroring `content.js`'s `if (window === window.top) return;` guard) — it
  never touches any other frame or page.
- Implementation ports the algorithm from `watch_together/extension/content.js`
  (L-R classic cancel + 5-band EQ + limiter), with attribution, via
  `apps/desktop/src-tauri`'s `initialization_script_for_all_frames`. No code
  or asset is copied from `watch_together` by file move; it is re-typed/ported
  with a comment crediting the source file and its MIT license
  (`watch_together/extension/THIRD-PARTY-NOTICES.txt`).
- AI vocal separation (`vocal-remover-v4.onnx`, MIT, tsurumeso) is **not**
  vendored into this repo (guardrail 8, absolute). If pursued, the model file
  is loaded from a user-chosen external path at runtime, the same pattern
  already used for SoundFonts.
- The ad-detection guard in `content.js` (`.ad-showing`/`.ad-interrupting`,
  bypassing every effect while an ad plays) is kept as-is in the port — this
  is required by guardrail 4, not relaxed by it.

## Consequences

- Vocal cut + EQ can work uniformly across MIDI and YouTube.
- The exception is narrow and written down, so a worker ticket that touches
  YouTube-embed script injection does not get auto-flagged as a
  `rule_violation` the way T-A3's scope check did; it cites this ADR instead.
- AI vocal separation's feasibility inside WKWebView (WebGPU support, model
  load time) is unconfirmed — tracked as a separate, later-approved spike,
  not blocking the classic vocal-cut/EQ feature.

## Update 2026-12-08

The exception also covers key (pitch) shifting of the embed's audio, using the
vendored `signalsmith-stretch` 1.3.2. Same limits as above, including stepping
aside during ads.

## Update 2026-12-08: AI vocal removal, and no YouTube effects on macOS

AI vocal removal falls under the same audio-processing exception. The network
runs in the app's own page; the embed only exchanges audio chunks with it and
holds the picture back by the audio delay. Ads bypass both.

Measured in WKWebView: `createMediaElementSource` on a local file reads a
signal, on a YouTube clip (Media Source) it reads silence. Every YouTube effect
(left-right cut, EQ, key, AI) depends on that tap, so none works on macOS. The
UI hides them and the embed script does nothing unless the webview is Chromium.
On Windows (WebView2) they are untested.
