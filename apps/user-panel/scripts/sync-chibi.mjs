// Copies the chibi character modules to the desktop app, which draws the same
// characters: node apps/user-panel/scripts/sync-chibi.mjs
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
const from = fileURLToPath(new URL("../src/chibi", import.meta.url));
const to = fileURLToPath(new URL("../../desktop/ui/src/chibi", import.meta.url));
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
console.log("chibi synced to", to);
