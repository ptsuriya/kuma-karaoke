// Copies the vocal model and ONNX Runtime into the UI's public folder, where the
// build picks them up. They are not committed. Reads the watch_together checkout
// without changing it (set WATCH_TOGETHER if it is elsewhere). Run once per
// machine that builds the app: node apps/desktop/copy-ai-assets.mjs
import { copyFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const from = process.env.WATCH_TOGETHER ?? join(here, "../../../watch_together");
const to = join(here, "ui/public/ai/vendor");
const runtime = join(from, "node_modules/onnxruntime-web/dist");
mkdirSync(to, { recursive: true });
for (const file of [
  join(runtime, "ort.webgpu.min.mjs"),
  join(runtime, "ort-wasm-simd-threaded.asyncify.mjs"),
  join(runtime, "ort-wasm-simd-threaded.asyncify.wasm"),
  join(from, "extension/ai/vocal-remover-v4.onnx"),
]) {
  copyFileSync(file, join(to, basename(file)));
  console.log("copied", basename(file));
}
