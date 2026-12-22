// YouTube playback through the official IFrame Player API only. Ads and
// playback restrictions are left entirely to YouTube.
import { useEffect, useRef } from "react";
import type { AiState } from "./aiVocal";
import { KEY_HOST, readFromKey, sendToKey } from "./web/kumaKey";
import { START_EVENT, WEB_MODE } from "./web/mode";

export type YouTubeController = {
  destroy(): void;
  setVolume(volume: number): void;
  pauseVideo(): void;
  playVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getAvailablePlaybackRates(): number[];
  getPlaybackRate(): number;
  setPlaybackRate(rate: number): void;
};
type YTApi = {
  Player: new (element: HTMLElement, options: object) => YouTubeController;
};

const EMBED_CMD_SOURCE = "kuma-yt-embed-cmd";
const EMBED_STATUS_SOURCE = "kuma-yt-embed-status";

/**
 * Whether key, EQ and vocal cut can reach a YouTube clip. WebKit (macOS) gives
 * silence for Media Source video, so only Chromium can: WebView2 on Windows,
 * or the Chrome window on the Mac once it is ready (chromeStage.ts). A live
 * binding: it changes when the Chrome window starts or stops. With KUMA itself
 * open in Chrome, it is the KUMA Key extension that does it, once it answers.
 */
export let YOUTUBE_AUDIO_AVAILABLE = !WEB_MODE && navigator.userAgent.includes("Chrome/");

export function setYouTubeAudioAvailable(available: boolean) {
  if (WEB_MODE) return;
  YOUTUBE_AUDIO_AVAILABLE = navigator.userAgent.includes("Chrome/") || available;
}

type EqGains = number[];

export type YouTubeEmbedStatus = {
  type: "ready" | "status" | "error";
  semitones?: number;
  pitchError?: string;
  aiError?: string;
  vocalCut?: number;
  eq?: EqGains;
  adPlaying?: boolean;
  message?: string;
  /** From the KUMA Key extension: its version and its own vocal network. */
  version?: string;
  ai?: AiState;
};

/** The extension answered, here or in the TV window. */
export function keyExtensionFound() {
  YOUTUBE_AUDIO_AVAILABLE = true;
}

export type EmbedCommandType = "hello" | "vocals" | "eq" | "key" | "ai-port";
export type EmbedSink = (type: EmbedCommandType, payload: Record<string, unknown>) => void;

/**
 * While the TV window holds the clip, embed commands go there instead of to
 * this window's iframe. Message ports cannot cross windows, so "ai-port" is
 * dropped: the TV window connects its own vocal-removal worker.
 */
let embedSink: EmbedSink | null = null;

export function setEmbedSink(sink: EmbedSink | null) {
  embedSink = sink;
}

/** Posts a command into the cross-origin YouTube embed iframe. */
export function sendEmbedCommand(
  _player: YouTubeController | null,
  type: EmbedCommandType,
  payload: {
    amount?: number;
    semitones?: number;
    engine?: "ai" | "classic";
    chunk?: number;
    shift?: number;
    gains?: EqGains;
  } = {},
  transfer: Transferable[] = [],
) {
  // Any command makes the embed take over the clip's audio.
  if (!YOUTUBE_AUDIO_AVAILABLE) return;
  if (embedSink) {
    if (type !== "ai-port") embedSink(type, payload);
    return;
  }
  const frame = document.querySelector("iframe");
  if (WEB_MODE) return sendToKey(frame, type, payload);
  frame?.contentWindow?.postMessage({ source: EMBED_CMD_SOURCE, type, ...payload }, "*", transfer);
}

/** Subscribes to status messages posted back from the embed. */
export function onEmbedStatus(handler: (status: YouTubeEmbedStatus) => void): () => void {
  const listener = (event: MessageEvent) => {
    if (WEB_MODE) {
      const status = readFromKey(event);
      if (status) {
        keyExtensionFound();
        handler(status);
      }
      return;
    }
    const data = event.data;
    if (!data || typeof data !== "object" || data.source !== EMBED_STATUS_SOURCE) return;
    const status: YouTubeEmbedStatus = {
      type: data.type,
      semitones: data.semitones,
      pitchError: data.pitchError,
      aiError: data.aiError,
      vocalCut: data.vocalCut,
      eq: data.eq,
      adPlaying: data.adPlaying,
      message: data.message,
    };
    console.debug("[kuma-yt-embed]", status);
    handler(status);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

declare global {
  interface Window {
    YT?: YTApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let api: Promise<YTApi> | null = null;

/** The host volume (0-100). Fades run between silence and this level. */
let level = 100;

/**
 * Loudness-matching factor for YouTube (1 = none). YouTube already plays
 * loud music at about -14 LUFS and KUMA brings MIDI songs to -16 LUFS, so
 * with loudness matching on, clips play 2 dB lower to sit beside them. Only
 * the IFrame API's `setVolume` is used, never the audio itself.
 */
export const YOUTUBE_LOUDNESS_TRIM = 10 ** (-2 / 20);
let trim = 1;

/** The volume actually sent to the player: host level times the trim. */
export function effectiveLevel() {
  return Math.round(level * trim);
}

export function setYouTubeLevel(player: YouTubeController | null, value: number) {
  level = Math.max(0, Math.min(100, Math.round(value)));
  player?.setVolume(effectiveLevel());
}

/** Turns YouTube's loudness-matching trim on or off. */
export function setYouTubeLoudness(player: YouTubeController | null, enabled: boolean) {
  trim = enabled ? YOUTUBE_LOUDNESS_TRIM : 1;
  player?.setVolume(effectiveLevel());
}

/** Ramps volume, with `from` and `to` as percentages of the host volume. */
export async function rampYouTubeVolume(
  player: YouTubeController,
  from: number,
  to: number,
  durationMs = 300,
) {
  const steps = durationMs <= 0 ? 1 : 6;
  const interval = durationMs / steps;
  for (let step = 0; step <= steps; step += 1) {
    player.setVolume(
      Math.round(((from + ((to - from) * step) / steps) * level * trim) / 100),
    );
    if (step < steps) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, interval));
    }
  }
}

/**
 * The speeds this clip offers within the 70%-130% the host can pick, slowest
 * first. One entry (just 1) means the clip cannot change speed.
 */
export function youtubeRates(player: YouTubeController | null): number[] {
  let rates: number[] = [];
  try {
    rates = player?.getAvailablePlaybackRates() ?? [];
  } catch {
    rates = [];
  }
  const usable = rates.filter((rate) => rate >= 0.7 - 1e-9 && rate <= 1.3 + 1e-9);
  return [...new Set([1, ...usable])].sort((a, b) => a - b);
}

/** The offered rate nearest `wanted`, ties going to normal speed. */
export function nearestRate(rates: number[], wanted: number) {
  return rates.reduce(
    (best, rate) => {
      const gap = Math.abs(rate - wanted) - Math.abs(best - wanted);
      return gap < -1e-9 || (Math.abs(gap) <= 1e-9 && rate === 1) ? rate : best;
    },
    1,
  );
}

/** The next offered rate above (`direction` 1) or below (-1) `current`. */
export function steppedRate(rates: number[], current: number, direction: 1 | -1) {
  const next =
    direction > 0
      ? rates.find((rate) => rate > current + 1e-9)
      : [...rates].reverse().find((rate) => rate < current - 1e-9);
  return next ?? current;
}

function loadApi() {

  api ??= new Promise<YTApi>((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      api = null;
      script.remove();
      reject(new Error("offline"));
    };
    document.head.appendChild(script);
  });
  return api;
}

/** Returns the video id of a YouTube link, or null for anything else. */
export function youtubeId(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be") id = parts[0];
  else if (host === "youtube.com") {
    id = ["shorts", "embed", "live"].includes(parts[0])
      ? parts[1]
      : url.searchParams.get("v");
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export function YouTubeScreen(props: {
  videoId: string;
  onEnded: () => void;
  onError: (message: string) => void;
  rampOnReady?: boolean;
  /** Where to resume when the clip moves between windows. */
  startSeconds?: number;
  startPaused?: boolean;
  onReady?: (player: YouTubeController) => void;
  onPlayingChange?: (playing: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const handlers = useRef(props);
  handlers.current = props;

  useEffect(() => {
    let player: YouTubeController | undefined;
    let disposed = false;
    // A clip that Chrome held back until the first click goes on from there.
    const onStart = () => {
      if (!handlers.current.startPaused) player?.playVideo?.();
    };
    window.addEventListener(START_EVENT, onStart);
    loadApi().then(
      (yt) => {
        if (disposed || !box.current) return;
        const target = document.createElement("div");
        box.current.replaceChildren(target);
        player = new yt.Player(target, {
          videoId: props.videoId,
          // Where the KUMA Key extension works.
          ...(WEB_MODE ? { host: KEY_HOST } : {}),
          width: "100%",
          height: "100%",
          // origin must match the page's real origin for the IFrame API's
          // postMessage validation to pass (error 153 otherwise) — now a
          // real http://localhost:<port> in both dev and packaged builds.
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: (event: { target: YouTubeController }) => {
              const { startSeconds, startPaused } = handlers.current;
              if (startSeconds && startSeconds > 0) event.target.seekTo(startSeconds, true);
              if (startPaused) event.target.pauseVideo();
              // Ask the extension to report, in case it was there before this page listened.
              if (WEB_MODE) sendToKey(box.current?.querySelector("iframe") ?? null, "hello", {});
              handlers.current.onReady?.(event.target);
              if (handlers.current.rampOnReady) {
                void rampYouTubeVolume(event.target, 0, 100).catch(() => undefined);
              } else {
                event.target.setVolume(effectiveLevel());
              }
            },
            onStateChange: (event: { data: number }) => {
              if (event.data === 0) handlers.current.onEnded();
              // 1 playing, 2 paused (the IFrame API player states).
              if (event.data === 1) handlers.current.onPlayingChange?.(true);
              if (event.data === 2) handlers.current.onPlayingChange?.(false);
            },
            onError: (event: { data: number }) =>
              handlers.current.onError(
                [101, 150].includes(event.data)
                  ? "เจ้าของคลิปไม่อนุญาตให้เล่นนอก YouTube เลือกคลิปอื่น"
                  : `YouTube เล่นคลิปนี้ไม่ได้ (รหัส ${event.data})`,
              ),
          },
        });
      },
      () => handlers.current.onError("ต่อ YouTube ไม่ได้ ตรวจอินเทอร์เน็ต"),
    );
    return () => {
      disposed = true;
      window.removeEventListener(START_EVENT, onStart);
      player?.destroy();
    };
  }, [props.videoId]);

  return <div className="video" ref={box} />;
}
