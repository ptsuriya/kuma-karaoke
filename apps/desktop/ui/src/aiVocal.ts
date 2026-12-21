// Owns the vocal-removal worker. The model loads once per app session; every
// YouTube video then gets its own audio port into it. On the Mac the clip
// plays in Chrome, so the worker runs there instead (chromeStage.ts, AI_STAGE)
// and this file drives it over DevTools; the states and rules are the same.
import { chromeStage, type AiMessage } from "./chromeStage";
import { sendEmbedCommand } from "./youtube";

export type AiState = "off" | "loading" | "ready" | "unsupported" | "slow" | "error";

/** Loading the model and building its GPU pipelines. Chrome also has to be handed 40 MB first. */
const BOOT_TIMEOUT_MS = 45_000;
const CHROME_BOOT_TIMEOUT_MS = 90_000;

let worker: Worker | null = null;
let inChrome = false;
let chromeRunning = false;
let unsubscribeChrome: (() => void) | null = null;
let sizes: { chunk: number; shift: number } | null = null;
let state: AiState = "off";
let slowReports = 0;
let timeout = 0;
let listener: (state: AiState) => void = () => undefined;

function setState(next: AiState) {
  state = next;
  listener(next);
}

function shutdown() {
  window.clearTimeout(timeout);
  worker?.terminate();
  worker = null;
  if (chromeRunning) void chromeStage.evaluate("window.kumaAi && window.kumaAi.stop()").catch(() => undefined);
  chromeRunning = false;
  unsubscribeChrome?.();
  unsubscribeChrome = null;
  sizes = null;
}

function fail(next: AiState, detail?: unknown) {
  console.warn("[kuma-ai]", next, detail);
  shutdown();
  setState(next);
}

function onMessage(data: AiMessage) {
  if (data.type === "ready") {
    window.clearTimeout(timeout);
    sizes = { chunk: Number(data.chunk), shift: Number(data.shift) };
    setState("ready");
  } else if (data.type === "failed") {
    const reason = data.reason === "no-webgpu" ? "unsupported" : data.reason === "slow" ? "slow" : "error";
    fail(reason, data.detail ?? data.reason);
  } else if (data.type === "stats") {
    // Three reports in a row with more chunks skipped than run: it cannot keep up.
    slowReports = Number(data.skipped) > Number(data.runs) ? slowReports + 1 : 0;
    if (slowReports >= 3) fail("slow", data.msPerRun);
  }
}

export function watchAi(handler: (state: AiState) => void) {
  listener = handler;
  handler(state);
}

/** Where the worker runs: in Chrome while clips play there, else on this page. Switching starts over. */
export function setAiInChrome(value: boolean) {
  if (value === inChrome) return;
  inChrome = value;
  if (state !== "off") {
    shutdown();
    setState("off");
  }
}

export function startAi() {
  if (state !== "off" && state !== "error") return;
  slowReports = 0;
  setState("loading");
  if (inChrome) {
    unsubscribeChrome = chromeStage.subscribe((event) => {
      if (event.type === "ai") onMessage(event.data);
    });
    chromeRunning = true;
    void chromeStage.evaluate("window.kumaAi.boot()").catch((error: unknown) => fail("error", error));
    timeout = window.setTimeout(() => fail("error", "timeout"), CHROME_BOOT_TIMEOUT_MS);
    return;
  }
  worker = new Worker("/ai/worker.js", { type: "module" });
  worker.onerror = (event) => fail("error", event.message);
  worker.onmessage = ({ data }) => onMessage(data as AiMessage);
  worker.postMessage({ type: "boot" });
  timeout = window.setTimeout(() => fail("error", "timeout"), BOOT_TIMEOUT_MS);
}

/** Gives the video on screen a fresh path to the model. */
export function connectAi() {
  if (!sizes) return;
  if (inChrome) {
    if (chromeRunning) void chromeStage.evaluate("window.kumaAi.connect()").catch(() => undefined);
    return;
  }
  if (!worker) return;
  const channel = new MessageChannel();
  worker.postMessage({ type: "audio" }, [channel.port1]);
  sendEmbedCommand(null, "ai-port", sizes, [channel.port2]);
}

export function setAiAmount(value: number) {
  if (inChrome) {
    if (chromeRunning) void chromeStage.evaluate(`window.kumaAi.amount(${Number(value) || 0})`).catch(() => undefined);
    return;
  }
  worker?.postMessage({ type: "amount", value });
}
