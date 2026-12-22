/**
 * Whether this page is KUMA open in an ordinary Chrome, with the desktop app
 * behind it as the sound engine (docs/PLAN-web.md). Imported first by main.tsx:
 * bridge.ts later stands in for Tauri, after which the two look the same.
 */
export const WEB_MODE = import.meta.env.PROD && !("__TAURI_INTERNALS__" in window);

/** Sent on `window` when the host makes the click Chrome wants before it lets a clip sound. */
export const START_EVENT = "kuma-start";
