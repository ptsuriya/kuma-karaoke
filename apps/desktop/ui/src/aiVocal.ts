// Owns the vocal-removal worker. The model loads once per app session; every
// YouTube video then gets its own audio port into it.
import { sendEmbedCommand } from "./youtube";

export type AiState = "off" | "loading" | "ready" | "unsupported" | "slow" | "error";

/** Loading the model and building its GPU pipelines. */
const BOOT_TIMEOUT_MS = 45_000;

let worker: Worker | null = null;
let sizes: { chunk: number; shift: number } | null = null;
let state: AiState = "off";
let slowReports = 0;
let timeout = 0;
let listener: (state: AiState) => void = () => undefined;

function setState(next: AiState) {
  state = next;
  listener(next);
}

function fail(next: AiState, detail?: unknown) {
  window.clearTimeout(timeout);
  console.warn("[kuma-ai]", next, detail);
  worker?.terminate();
  worker = null;
  sizes = null;
  setState(next);
}

export function watchAi(handler: (state: AiState) => void) {
  listener = handler;
  handler(state);
}

export function startAi() {
  if (state !== "off" && state !== "error") return;
  slowReports = 0;
  setState("loading");
  worker = new Worker("/ai/worker.js", { type: "module" });
  worker.onerror = (event) => fail("error", event.message);
  worker.onmessage = ({ data }) => {
    if (data.type === "ready") {
      window.clearTimeout(timeout);
      sizes = { chunk: data.chunk, shift: data.shift };
      setState("ready");
    } else if (data.type === "failed") {
      const reason = data.reason === "no-webgpu" ? "unsupported" : data.reason === "slow" ? "slow" : "error";
      fail(reason, data.detail ?? data.reason);
    } else if (data.type === "stats") {
      // Three reports in a row with more chunks skipped than run: it cannot keep up.
      slowReports = data.skipped > data.runs ? slowReports + 1 : 0;
      if (slowReports >= 3) fail("slow", data.msPerRun);
    }
  };
  worker.postMessage({ type: "boot" });
  timeout = window.setTimeout(() => fail("error", "timeout"), BOOT_TIMEOUT_MS);
}

/** Gives the video on screen a fresh path to the model. */
export function connectAi() {
  if (!worker || !sizes) return;
  const channel = new MessageChannel();
  worker.postMessage({ type: "audio" }, [channel.port1]);
  sendEmbedCommand(null, "ai-port", sizes, [channel.port2]);
}

export function setAiAmount(value: number) {
  worker?.postMessage({ type: "amount", value });
}
