// The KUMA Key extension changes the sound of a YouTube clip from inside the
// embed, in the user's own Chrome. This speaks its messages (the protocol is
// at the top of the extension's content.js) in terms of the app's own.
import type { EqGains } from "../eq";
import type { AiState } from "../aiVocal";
import type { EmbedCommandType, YouTubeEmbedStatus } from "../youtube";

export const KEY_HOST = "https://www.youtube-nocookie.com";
/** The first version with AI vocal removal. */
export const KEY_AI_VERSION = "1.4.0";

/** Version of the extension that answered, or null while none has. */
export let keyVersion: string | null = null;

export function atLeast(version: string | null, wanted: string) {
  const [a, b] = [version ?? "0", wanted].map((text) => text.split(".").map(Number));
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return true;
}

const mean = (gains: EqGains, from: number, to: number) => {
  const part = gains.slice(from, to + 1);
  return Math.max(-8, Math.min(8, Math.round(part.reduce((sum, gain) => sum + gain, 0) / part.length)));
};

/** The app's ten bands on the extension's five, or on the three that versions before 1.3 have. */
export function extensionEq(gains: EqGains, version: string | null) {
  if (!atLeast(version, "1.3.0")) {
    return { low: mean(gains, 0, 3), mid: mean(gains, 4, 6), high: mean(gains, 7, 9) };
  }
  return {
    low: mean(gains, 0, 2),
    lowMid: mean(gains, 3, 4),
    mid: mean(gains, 5, 5),
    highMid: mean(gains, 6, 7),
    high: mean(gains, 8, 9),
  };
}

/** Sends one of the app's embed commands to the extension in `frame`. */
export function sendToKey(frame: HTMLIFrameElement | null, type: EmbedCommandType, payload: Record<string, unknown>) {
  if (type === "ai-port") return;
  const { gains, ...rest } = payload;
  const body = type === "eq" ? extensionEq(gains as EqGains, keyVersion) : rest;
  frame?.contentWindow?.postMessage({ source: "kuma-listening-party", type, ...body }, KEY_HOST);
}

/** Reads a message from the extension, or null for any other message. */
export function readFromKey(event: MessageEvent): (YouTubeEmbedStatus & { ai?: AiState; version: string }) | null {
  const data = event.data;
  if (event.origin !== KEY_HOST || !data || typeof data !== "object" || data.source !== "kuma-karaoke-key") return null;
  if (data.type !== "ready" && data.type !== "status" && data.type !== "error") return null;
  keyVersion = String(data.version ?? "0");
  return {
    type: data.type,
    version: keyVersion,
    semitones: data.semitones,
    vocalCut: data.vocalCut,
    adPlaying: data.adPlaying,
    message: data.message,
    ai: data.ai,
  };
}
