// YouTube through the user's Google Chrome, driven over the DevTools Protocol
// (docs/PLAN-youtube-chrome.md). WebKit gives Web Audio silence for YouTube,
// Chrome does not: the same embed scripts the Windows build injects into its
// WebView2 frames go into the YouTube frame of a Chrome window here, so key,
// EQ and vocal cut work on the Mac.
import { invoke } from "@tauri-apps/api/core";
import { availableMonitors, currentMonitor, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";
import shim from "../../src-tauri/worklet-shim.js?raw";
import stretch from "../../src-tauri/vendor/signalsmith-stretch.js?raw";
import embed from "../../src-tauri/youtube-embed.js?raw";
import type { YouTubeController } from "./youtube";

/** The page Chrome opens: the hosted queue server, so YouTube sees a real https origin. */
export const CHROME_STAGE_URL = "https://karaoke.kumadesign.dev/guest/yt-stage.html";

// Same wrapper as INIT_SCRIPT in src-tauri/src/lib.rs.
const INJECT = [
  "(() => {\nif (window === window.top || !/(^|\\.)youtube(-nocookie)?\\.com$/.test(location.hostname)) return;\n",
  shim,
  "\n",
  stretch,
  "\n",
  embed,
  "\n})();",
].join("");

/**
 * The vocal-removal worker, run by the stage page itself so its audio port can
 * reach the YouTube frame. Its files (public/ai, copied there by
 * copy-ai-assets.mjs) never go to the server: Chrome asks for them under
 * kuma-ai/ next to the stage page, and the app answers from its own bundle
 * (see serveAi), so the model stays on this machine.
 */
const AI_STAGE = `(() => {
  if (window !== window.top) return;
  let worker = null, sizes = null;
  const emit = (data) => { try { window.kumaEmit(JSON.stringify({ type: "ai", data })); } catch {} };
  window.kumaAi = {
    boot() {
      if (worker) return true;
      worker = new Worker("kuma-ai/worker.js", { type: "module" });
      worker.onerror = (event) => emit({ type: "failed", reason: "load", detail: event.message || "worker" });
      worker.onmessage = ({ data }) => {
        if (data && data.type === "ready") sizes = { chunk: data.chunk, shift: data.shift };
        emit(data);
      };
      worker.postMessage({ type: "boot" });
      return true;
    },
    connect() {
      const frame = document.querySelector("#player iframe");
      if (!worker || !sizes || !frame || !frame.contentWindow) return false;
      const channel = new MessageChannel();
      worker.postMessage({ type: "audio" }, [channel.port1]);
      frame.contentWindow.postMessage({ source: "kuma-yt-embed-cmd", type: "ai-port", ...sizes }, "*", [channel.port2]);
      return true;
    },
    amount(value) { if (worker) worker.postMessage({ type: "amount", value }); return true; },
    stop() { if (worker) worker.terminate(); worker = null; sizes = null; return true; },
  };
})();`;

/** What Chrome may ask for under kuma-ai/, and its content type. */
const AI_FILES: Record<string, string> = {
  "worker.js": "text/javascript",
  "stream.js": "text/javascript",
  "vendor/ort.webgpu.min.mjs": "text/javascript",
  "vendor/ort-wasm-simd-threaded.asyncify.mjs": "text/javascript",
  "vendor/ort-wasm-simd-threaded.asyncify.wasm": "application/wasm",
  "vendor/vocal-remover-v4.onnx": "application/octet-stream",
};
const AI_URL_PATTERN = "*://karaoke.kumadesign.dev/guest/kuma-ai/*";

/** A file of the app's bundle as base64, which is how DevTools takes a response body. */
async function bundleBase64(path: string): Promise<string> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const blob = await response.blob();
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

export type AiMessage = { type: string; [key: string]: unknown };

export type StageEvent =
  | { type: "ai"; data: AiMessage }
  | { type: "page" }
  | { type: "ready"; duration: number; rates: number[] }
  | { type: "state"; state: number }
  | { type: "time"; current: number; duration: number; state: number; rate: number }
  | { type: "ended" }
  | { type: "error"; code: number }
  | { type: "embed"; status: Record<string, unknown> };

type CdpMessage = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
  sessionId?: string;
};

/** One DevTools connection to the stage Chrome. */
class Cdp {
  private next = 0;
  private waiting = new Map<number, { resolve: (value: CdpMessage) => void; reject: (error: Error) => void }>();
  onEvent: (message: CdpMessage) => void = () => undefined;
  onClose: () => void = () => undefined;

  private constructor(private socket: WebSocket) {
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as CdpMessage;
      if (message.id !== undefined) {
        const entry = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) entry?.reject(new Error(message.error.message));
        else entry?.resolve(message);
      } else this.onEvent(message);
    };
    socket.onclose = () => {
      for (const entry of this.waiting.values()) entry.reject(new Error("Chrome ปิดไปแล้ว"));
      this.waiting.clear();
      this.onClose();
    };
  }

  static open(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.onopen = () => resolve(new Cdp(socket));
      socket.onerror = () => reject(new Error("ต่อ Chrome ไม่ได้"));
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<CdpMessage> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  close() {
    this.socket.close();
  }
}

export type ChromeState = "off" | "starting" | "ready" | "error";

/**
 * The Chrome window that plays clips. One per app; `ChromeYouTube` handles
 * are made for each clip.
 */
export class ChromeStage {
  private cdp: Cdp | null = null;
  private page: string | null = null;
  private targetId: string | null = null;
  private starting: Promise<void> | null = null;
  private listeners = new Set<(event: StageEvent) => void>();
  private frameListeners = new Set<(jpeg: Blob) => void>();
  private modeListeners = new Set<(mode: "off" | "tv" | "mirror") => void>();
  /** "tv": fullscreen on a second screen; "mirror": hidden behind the app, its picture shown in the app. */
  mode: "off" | "tv" | "mirror" = "off";
  state: ChromeState = "off";
  error = "";
  onStateChange: (state: ChromeState) => void = () => undefined;

  /** Screencast frames (JPEG) while mirroring into the app. */
  onFrame(listener: (jpeg: Blob) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  subscribe(listener: (event: StageEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setState(state: ChromeState, error = "") {
    this.state = state;
    this.error = error;
    this.onStateChange(state);
  }

  /** Starts Chrome and connects, once; later calls wait for the same start. */
  start(): Promise<void> {
    if (this.state === "ready") return Promise.resolve();
    this.starting ??= this.connect().then(
      () => {
        this.starting = null;
        this.setState("ready");
      },
      (error: unknown) => {
        this.starting = null;
        this.cdp?.close();
        this.cdp = null;
        this.setState("error", error instanceof Error ? error.message : String(error));
        throw error;
      },
    );
    this.setState("starting");
    return this.starting;
  }

  private async connect() {
    const ws = await invoke<string>("chrome_stage_start", { origin: window.location.origin, url: CHROME_STAGE_URL });
    const cdp = await Cdp.open(ws);
    this.cdp = cdp;
    cdp.onClose = () => {
      this.cdp = null;
      this.page = null;
      if (this.state === "ready") this.setState("error", "หน้าต่าง Chrome ถูกปิด");
    };
    cdp.onEvent = (message) => void this.handle(message);

    let target: { targetId: string; url: string } | undefined;
    for (let attempt = 0; attempt < 50 && !target; attempt += 1) {
      const { result } = await cdp.send("Target.getTargets");
      const infos = (result?.targetInfos ?? []) as { targetId: string; type: string; url: string }[];
      target = infos.find((info) => info.type === "page" && info.url.startsWith(CHROME_STAGE_URL));
      if (!target) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (!target) throw new Error("Chrome ไม่ได้เปิดหน้าเล่นคลิป");
    this.targetId = target.targetId;
    const attached = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    const page = String(attached.result?.sessionId);
    this.page = page;
    await cdp.send("Runtime.enable", {}, page);
    await cdp.send("Runtime.addBinding", { name: "kumaEmit" }, page);
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page);
    // On the browser session, so the worker's own requests are caught too.
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: AI_URL_PATTERN }] });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: AI_STAGE }, page);
    // A page loaded before the binding existed: reload so every frame starts injected.
    await cdp.send("Page.enable", {}, page);
    await cdp.send("Page.reload", {}, page);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (await this.evaluate("typeof window.kuma === 'object'").catch(() => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("หน้าเล่นคลิปใน Chrome ไม่พร้อม");
  }

  private async handle(message: CdpMessage) {
    const cdp = this.cdp;
    if (!cdp) return;
    if (message.method === "Page.screencastFrame" && message.sessionId === this.page) {
      const params = message.params as { data: string; sessionId: number };
      void cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId }, this.page).catch(() => undefined);
      const bytes = Uint8Array.from(atob(params.data), (char) => char.charCodeAt(0));
      const jpeg = new Blob([bytes], { type: "image/jpeg" });
      for (const listener of this.frameListeners) listener(jpeg);
      return;
    }
    if (message.method === "Fetch.requestPaused" && !message.sessionId) {
      await this.serveAi(cdp, message.params as { requestId: string; request: { url: string } });
      return;
    }
    if (message.method === "Runtime.bindingCalled" && message.params?.name === "kumaEmit") {
      try {
        const event = JSON.parse(String(message.params.payload)) as StageEvent;
        for (const listener of this.listeners) listener(event);
      } catch {
        // a malformed report is skipped
      }
      return;
    }
    if (message.method === "Target.attachedToTarget") {
      const params = message.params as { sessionId: string; targetInfo: { type: string }; waitingForDebugger: boolean };
      const session = params.sessionId;
      try {
        if (params.targetInfo.type === "iframe") {
          await cdp.send("Page.enable", {}, session);
          await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: INJECT }, session);
        }
        await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, session);
      } finally {
        if (params.waitingForDebugger) await cdp.send("Runtime.runIfWaitingForDebugger", {}, session).catch(() => undefined);
      }
    }
  }

  /** Answers Chrome's request for one of the vocal remover's files from the app's bundle. */
  private async serveAi(cdp: Cdp, params: { requestId: string; request: { url: string } }) {
    const name = new URL(params.request.url).pathname.split("/kuma-ai/")[1] ?? "";
    const type = AI_FILES[name];
    try {
      if (!type) throw new Error(`not served: ${name}`);
      const body = await bundleBase64(`/ai/${name}`);
      await cdp.send("Fetch.fulfillRequest", {
        requestId: params.requestId,
        responseCode: 200,
        body,
        responseHeaders: [
          { name: "Content-Type", value: type },
          { name: "Cache-Control", value: "no-store" },
        ],
      });
    } catch (error) {
      console.warn("[kuma-ai] chrome", error);
      await cdp.send("Fetch.failRequest", { requestId: params.requestId, errorReason: "FileNotFound" }).catch(() => undefined);
    }
  }

  /** Runs an expression in the stage page and returns its value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    if (!this.cdp || !this.page) throw new Error("Chrome ยังไม่พร้อม");
    const response = await this.cdp.send(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true },
      this.page,
    );
    const result = response.result as { result?: { value?: T }; exceptionDetails?: { text?: string } } | undefined;
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.text ?? "evaluate failed");
    return result?.result?.value as T;
  }

  /** Calls `window.kuma.<name>(...args)` in the stage page. */
  call(name: string, ...args: unknown[]): Promise<unknown> {
    const list = args.map((arg) => JSON.stringify(arg)).join(", ");
    return this.evaluate(`window.kuma.${name}(${list})`);
  }

  /** Set while the host has the TV stage open: clips then go to that screen. */
  useTv = false;

  /**
   * The screen clips go to: one the app is not on, while the TV stage is open.
   * Told apart by position, since macOS names a screen by its model and two
   * monitors of the same model share a name.
   */
  private async tv() {
    if (!this.useTv) return null;
    const [monitors, own] = await Promise.all([availableMonitors(), currentMonitor()]);
    const at = own ?? (await primaryMonitor());
    return monitors.find((m) => m.position.x !== at?.position.x || m.position.y !== at?.position.y) ?? null;
  }

  async hasTv(): Promise<boolean> {
    return (await this.tv()) !== null;
  }

  private setMode(mode: "off" | "tv" | "mirror") {
    this.mode = mode;
    for (const listener of this.modeListeners) listener(mode);
  }

  onMode(listener: (mode: "off" | "tv" | "mirror") => void): () => void {
    this.modeListeners.add(listener);
    return () => this.modeListeners.delete(listener);
  }

  /**
   * Shows the Chrome window fullscreen on the TV (the screen that is not the
   * main one), or puts it away. With one screen it opens as a normal window.
   */
  show(visible: boolean): Promise<"tv" | "mirror" | "off"> {
    // One at a time: a hide must not overtake the show before it.
    const next = this.showing.then(
      () => this.place(visible),
      () => this.place(visible),
    );
    this.showing = next.catch(() => undefined);
    return next;
  }

  private showing: Promise<unknown> = Promise.resolve();

  private async windowState(windowId: number): Promise<string> {
    const found = await this.cdp?.send("Browser.getWindowBounds", { windowId });
    return String((found?.result?.bounds as { windowState?: string } | undefined)?.windowState ?? "");
  }

  /**
   * Puts the window in a state and waits until it is there. macOS animates the
   * change, and Chrome drops or refuses orders given meanwhile, so it is asked
   * again until it has happened.
   */
  private async setWindowState(windowId: number, wanted: "normal" | "fullscreen" | "minimized") {
    const there = (state: string) => state === wanted || (wanted === "normal" && state === "maximized");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (there(await this.windowState(windowId))) return;
      await this.cdp?.send("Browser.setWindowBounds", { windowId, bounds: { windowState: wanted } }).catch(() => undefined);
      for (let wait = 0; wait < 15; wait += 1) {
        if (there(await this.windowState(windowId))) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error(`หน้าต่าง Chrome ไม่ยอมเป็น ${wanted}`);
  }

  private async place(visible: boolean): Promise<"tv" | "mirror" | "off"> {
    if (!this.cdp || !this.targetId) return "off";
    const found = await this.cdp.send("Browser.getWindowForTarget", { targetId: this.targetId });
    const windowId = found.result?.windowId as number | undefined;
    if (windowId === undefined) return "off";
    if (!visible) {
      if (this.mode === "mirror" && this.page) await this.cdp.send("Page.stopScreencast", {}, this.page).catch(() => undefined);
      this.setMode("off");
      // A fullscreen window cannot be put away directly.
      if ((await this.windowState(windowId)) === "fullscreen") await this.setWindowState(windowId, "normal");
      // On the TV the stage window lies over it from here on, ready for the next clip.
      if (await this.tv()) return "off";
      await this.setWindowState(windowId, "minimized");
      return "off";
    }
    const tv = await this.tv();
    if (tv && this.mode === "tv" && (await this.windowState(windowId)) === "fullscreen") return "tv";
    // A window must be "normal" before it can move or go fullscreen.
    await this.setWindowState(windowId, "normal");
    if (tv) {
      const scale = tv.scaleFactor || 1;
      await this.cdp.send("Browser.setWindowBounds", {
        windowId,
        bounds: {
          left: Math.round(tv.position.x / scale),
          top: Math.round(tv.position.y / scale),
          width: Math.round(tv.size.width / scale),
          height: Math.round(tv.size.height / scale),
        },
      });
      await this.setWindowState(windowId, "fullscreen");
      await this.cdp.send("Target.activateTarget", { targetId: this.targetId }).catch(() => undefined);
      if (this.mode === "mirror" && this.page) await this.cdp.send("Page.stopScreencast", {}, this.page).catch(() => undefined);
      this.setMode("tv");
      return "tv";
    }
    // One screen: Chrome sits behind the app at the stage's size (it keeps
    // rendering: see the --disable-*-backgrounding flags), and its picture is
    // streamed into the app's stage, so everything shows in one window.
    const bounds = await stageAreaOnScreen();
    if (bounds) await this.cdp.send("Browser.setWindowBounds", { windowId, bounds });
    await getCurrentWindow().setFocus().catch(() => undefined);
    if (this.page && this.mode !== "mirror") {
      await this.cdp.send(
        "Page.startScreencast",
        { format: "jpeg", quality: 75, maxWidth: 1600, maxHeight: 900, everyNthFrame: 1 },
        this.page,
      );
    }
    this.setMode("mirror");
    return "mirror";
  }

  /** Closes Chrome. */
  async stop() {
    this.cdp?.close();
    this.cdp = null;
    this.page = null;
    await invoke("chrome_stage_stop").catch(() => undefined);
    this.setState("off");
  }
}

/** The app's stage area in screen points, or null when it cannot be measured. */
async function stageAreaOnScreen(): Promise<{ left: number; top: number; width: number; height: number } | null> {
  const area = document.querySelector(".screen")?.getBoundingClientRect();
  if (!area || area.width < 200) return null;
  const win = getCurrentWindow();
  const [position, scale] = await Promise.all([win.innerPosition(), win.scaleFactor()]);
  return {
    left: Math.round(position.x / scale + area.left),
    top: Math.round(position.y / scale + area.top),
    width: Math.round(area.width),
    height: Math.round(area.height),
  };
}

export const chromeStage = new ChromeStage();

/** Whether this machine needs Chrome for YouTube audio (WebKit, i.e. the Mac). */
export const CHROME_STAGE_USEFUL = !navigator.userAgent.includes("Chrome/");

/**
 * The host's handle on a clip that plays in the Chrome window. Same shape as
 * the IFrame API player; the clock comes from the page's `time` reports.
 */
export class ChromeYouTube implements YouTubeController {
  private current = 0;
  private duration = 0;
  private state = -1;
  private reportedAt = performance.now();
  private rate = 1;
  private rates: number[] = [1];

  update(event: StageEvent) {
    if (event.type === "ready") {
      this.duration = event.duration;
      if (Array.isArray(event.rates) && event.rates.length > 0) this.rates = event.rates;
    } else if (event.type === "state") {
      this.current = this.getCurrentTime();
      this.reportedAt = performance.now();
      this.state = event.state;
    } else if (event.type === "time") {
      this.current = event.current;
      this.duration = event.duration;
      this.state = event.state;
      if (event.rate > 0) this.rate = event.rate;
      this.reportedAt = performance.now();
    }
  }

  destroy() {
    void chromeStage.call("stop").catch(() => undefined);
  }

  setVolume(volume: number) {
    void chromeStage.call("setVolume", volume).catch(() => undefined);
  }

  pauseVideo() {
    this.current = this.getCurrentTime();
    this.reportedAt = performance.now();
    this.state = 2;
    void chromeStage.call("pause").catch(() => undefined);
  }

  playVideo() {
    void chromeStage.call("play").catch(() => undefined);
  }

  seekTo(seconds: number) {
    this.current = seconds;
    this.reportedAt = performance.now();
    void chromeStage.call("seek", seconds).catch(() => undefined);
  }

  getCurrentTime() {
    if (this.state !== 1) return this.current;
    const since = ((performance.now() - this.reportedAt) / 1000) * this.rate;
    return this.duration > 0 ? Math.min(this.duration, this.current + since) : this.current + since;
  }

  getDuration() {
    return this.duration;
  }

  getPlayerState() {
    return this.state;
  }

  getAvailablePlaybackRates() {
    return this.rates;
  }

  getPlaybackRate() {
    return this.rate;
  }

  setPlaybackRate(rate: number) {
    this.current = this.getCurrentTime();
    this.reportedAt = performance.now();
    this.rate = rate;
    void chromeStage.call("setRate", rate).catch(() => undefined);
  }
}
