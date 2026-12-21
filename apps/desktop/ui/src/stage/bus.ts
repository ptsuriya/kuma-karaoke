// Messages between the host console (main window) and the TV stage window
// (`?view=stage`, docs/PLAN-gaps.md G1). They travel as Tauri events, which
// reach every window. The dev mock swaps in a BroadcastChannel so the flow
// can be tried with two browser tabs.
import { emit, listen } from "@tauri-apps/api/event";
import type { QueueItem } from "../useQueue";
import type { NowPlaying, StageVideo } from "../components/Stage";
import type { YouTubeEmbedStatus } from "../youtube";
import type { AiState } from "../aiVocal";

/** Everything the stage window shows. Sent when it changes, never per frame. */
export type StageState = {
  /** The clip the stage window should play, null when none (or not its turn). */
  video: StageVideo | null;
  /** The MIDI song, with what the stage needs to read `position` itself. */
  playing: (NowPlaying & { generation: number; startOffset: number }) | null;
  playingItem: QueueItem | null;
  paused: boolean;
  busy: boolean;
  upNext: QueueItem | null;
  queue: QueueItem[];
  banner: string;
  joinUrl: string;
  joinCode: string;
  /** Host volume 0-100, the level YouTube fades run to. */
  volume: number;
  /** Loudness matching: the clip plays 2 dB lower (`setVolume` only). */
  loudness: boolean;
  /** Whether the host wants the AI vocal cut for the clip. */
  aiWanted: boolean;
  /** The queue is held after the current song. */
  queueHeld?: boolean;
  /** The next singer's introduction, shown between songs. */
  intro?: QueueItem | null;
};

/** Host to stage, for the clip identified by `run`. */
export type StageCommand =
  | { type: "play"; run: number }
  | { type: "pause"; run: number }
  | { type: "seek"; run: number; seconds: number }
  | { type: "volume"; run: number; value: number }
  | { type: "rate"; run: number; rate: number }
  | { type: "embed"; run: number; command: string; payload: Record<string, unknown> };

/** Stage to host. */
export type StageStatus =
  | { type: "hello" }
  /** `rates`: what `getAvailablePlaybackRates()` gave for the clip. */
  | { type: "ready"; run: number; rates?: number[] }
  | { type: "ended"; run: number }
  | { type: "error"; run: number; message: string }
  | { type: "playing"; run: number; playing: boolean }
  | {
      type: "time";
      run: number;
      current: number;
      duration: number;
      state: number;
      /** The playback rate in effect, and the rates the clip offers. */
      rate?: number;
      rates?: number[];
    }

  | { type: "embed"; status: YouTubeEmbedStatus }
  | { type: "ai"; state: AiState };

type Events = {
  "stage-state": StageState;
  "stage-command": StageCommand;
  "stage-status": StageStatus;
  /** The stage window went away (closed by the host, the OS, or Alt+F4). */
  "stage-closed": null;
};
export type StageEvent = keyof Events;

export type StageBus = {
  emit(name: string, payload: unknown): void;
  listen(name: string, handler: (payload: unknown) => void): () => void;
};

declare global {
  interface Window {
    /** Set by the dev mock only. */
    __KUMA_STAGE_BUS__?: StageBus;
  }
}

export function emitStage<E extends StageEvent>(name: E, payload: Events[E]) {
  const bus = window.__KUMA_STAGE_BUS__;
  if (bus) bus.emit(name, payload);
  else void emit(name, payload).catch((error) => console.warn("[stage]", name, error));
}

export function listenStage<E extends StageEvent>(
  name: E,
  handler: (payload: Events[E]) => void,
): () => void {
  const bus = window.__KUMA_STAGE_BUS__;
  if (bus) return bus.listen(name, (payload) => handler(payload as Events[E]));
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen<Events[E]>(name, (event) => handler(event.payload))
    .then((remove) => {
      if (disposed) remove();
      else unlisten = remove;
    })
    .catch((error) => console.warn("[stage]", name, error));
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** Whether this page is the TV stage window. */
export const IS_STAGE_VIEW = new URLSearchParams(window.location.search).get("view") === "stage";
