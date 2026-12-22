// Stands in for Tauri when KUMA runs in Chrome: commands go to the desktop app
// over a WebSocket (src-tauri/src/web.rs), its events come back the same way,
// and what concerns windows is done by the browser.
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { StageBus } from "../stage/bus";

type Reply = { id?: number; ok?: unknown; err?: string; event?: string; payload?: unknown };

const ENGINE = `ws://127.0.0.1:${Number(window.location.port) + 1}`;
const STAGE_NAME = "kuma-stage";

let socket: WebSocket | null = null;
let lastId = 0;
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: string) => void }>();

/** Runs a command in the desktop app. */
export function engine<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    if (socket?.readyState !== WebSocket.OPEN) return reject("โปรแกรม KUMA ไม่ได้เปิดอยู่");
    const id = (lastId += 1);
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
    socket.send(JSON.stringify({ id, cmd, args }));
  });
}

/** Connects, trying until the app answers. `onLost` runs if it goes away later. */
export function connect(onLost: () => void): Promise<void> {
  return new Promise((resolve) => {
    const attempt = () => {
      const next = new WebSocket(ENGINE);
      let opened = false;
      next.onopen = () => {
        opened = true;
        socket = next;
        resolve();
      };
      next.onmessage = ({ data }) => {
        const reply = JSON.parse(String(data)) as Reply;
        if (reply.event) {
          void emit(reply.event, reply.payload);
          return;
        }
        const call = waiting.get(reply.id ?? -1);
        waiting.delete(reply.id ?? -1);
        if (reply.err !== undefined) call?.reject(reply.err);
        else call?.resolve(reply.ok);
      };
      next.onclose = () => {
        if (!opened) {
          window.setTimeout(attempt, 1000);
          return;
        }
        waiting.forEach(({ reject }) => reject("โปรแกรม KUMA ปิดไปแล้ว"));
        waiting.clear();
        onLost();
      };
    };
    attempt();
  });
}

// The console and the TV window are two pages of the same browser.
const channel = new BroadcastChannel("kuma-stage");
const handlers = new Map<string, Set<(payload: unknown) => void>>();
channel.onmessage = ({ data }) => handlers.get(data.name)?.forEach((handler) => handler(data.payload));
export const bus: StageBus = {
  emit: (name, payload) => channel.postMessage({ name, payload }),
  listen: (name, handler) => {
    const set = handlers.get(name) ?? new Set();
    handlers.set(name, set);
    set.add(handler);
    return () => set.delete(handler);
  },
};

type Screens = { screens: { availLeft: number; availTop: number; availWidth: number; availHeight: number }[]; currentScreen: unknown };

/** Opens the TV window, on the other screen if Chrome may see it. True when it is there. */
async function openStageWindow(): Promise<boolean> {
  const details = await (window as unknown as { getScreenDetails?: () => Promise<Screens> })
    .getScreenDetails?.()
    .catch(() => null);
  const tv = details?.screens
    .filter((screen) => screen !== details.currentScreen)
    .sort((a, b) => b.availWidth * b.availHeight - a.availWidth * a.availHeight)[0];
  const place = tv
    ? `left=${tv.availLeft},top=${tv.availTop},width=${tv.availWidth},height=${tv.availHeight}`
    : "width=1280,height=720";
  const opened = window.open("/?view=stage", STAGE_NAME, `popup,${place}`);
  if (!opened) throw "Chrome กันหน้าต่างไว้ กดเปิดจอทีวีอีกครั้ง";
  opened.focus();
  return !!tv;
}

async function setFullscreen(on: boolean) {
  if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
  if (!on && document.fullscreenElement) await document.exitFullscreen();
}

/** Makes `invoke`, `listen`, `emit` and the window calls work on this page. */
export function standInForTauri(stage: boolean) {
  mockWindows(stage ? "stage" : "main", "main", "stage");
  mockIPC(
    async (cmd, raw) => {
      const args = (raw ?? {}) as Record<string, unknown>;
      if (cmd.startsWith("plugin:window|")) {
        if (cmd.endsWith("|set_fullscreen")) return setFullscreen(Boolean(args.value));
        if (cmd.endsWith("|is_fullscreen")) return !!document.fullscreenElement;
        return cmd.endsWith("|is_decorated") ? true : null;
      }
      // Clips play on this very page, so there is no second Chrome to drive.
      if (cmd.startsWith("plugin:") || cmd.startsWith("chrome_stage_")) return null;
      if (cmd === "open_stage_window") return openStageWindow();
      if (cmd === "close_stage_window") return bus.emit("stage-close", null);
      return engine(cmd, args);
    },
    { shouldMockEvents: true },
  );
  window.__KUMA_STAGE_BUS__ = bus;
}
