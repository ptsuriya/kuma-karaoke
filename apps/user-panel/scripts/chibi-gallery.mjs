// Draws every chibi part on a default character into one page for review:
// node scripts/chibi-gallery.mjs  ->  docs/prototypes/chibi-gallery.PROTOTYPE.html
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = join(mkdtempSync(join(tmpdir(), "chibi-")), "chibi.mjs");
execFileSync("npx", ["--yes", "esbuild", join(here, "../src/chibi/index.ts"), "--bundle", "--format=esm", `--outfile=${out}`, "--log-level=error"], { stdio: "inherit" });
const { CHOICES, COLOURS, DEFAULT_LOOK, chibiSvg, mysterySvg } = await import(out);

const cell = (look, label, view = "full") =>
  `<figure><div class="${view}">${chibiSvg(look, view)}</div><figcaption>${label}</figcaption></figure>`;
let body = `<h2>mystery</h2><div class="row"><figure><div class="full">${mysterySvg("full")}</div></figure><figure><div class="head" style="background:#eec65d">${mysterySvg("head")}</div></figure></div>`;
for (const [key, list] of Object.entries(CHOICES)) {
  body += `<h2>${key} (${list.length})</h2><div class="row">`;
  for (const part of list) {
    const look = { ...DEFAULT_LOOK, [key]: part.id };
    if (key === "facialHair" || key === "glasses" || key === "hat") look.hair = DEFAULT_LOOK.hair;
    body += cell(look, `${part.id} · ${part.label}`, key === "logo" ? "full" : "head");
  }
  body += `</div>`;
}
body += `<h2>mixed</h2><div class="row">${CHOICES.hair.map((p, i) => cell({ ...DEFAULT_LOOK, hair: p.id, hairColor: COLOURS.hairColor[(i * 5 + 3) % COLOURS.hairColor.length], eyes: CHOICES.eyes[i % CHOICES.eyes.length].id, brows: CHOICES.brows[i % CHOICES.brows.length].id, shirtColor: COLOURS.shirtColor[i % 6], hat: CHOICES.hat[i + 1].id }, p.id, 'head')).join("")}</div>`;
body += `<h2>hair, full figure</h2><div class="row">${CHOICES.hair.map((p) => cell({ ...DEFAULT_LOOK, hair: p.id }, p.id)).join("")}</div>`;
body += `<h2>colours</h2><div class="row">${COLOURS.hairColor.map((c) => cell({ ...DEFAULT_LOOK, hairColor: c, hair: CHOICES.hair[Math.min(3, CHOICES.hair.length - 1)].id }, c, "head")).join("")}</div>`;
body += `<div class="row">${COLOURS.skinColor.map((c) => cell({ ...DEFAULT_LOOK, skinColor: c }, c, "head")).join("")}</div>`;
const html = `<!doctype html><meta charset=utf-8><title>PROTOTYPE · chibi parts</title><style>
body{margin:0;padding:16px;background:#2b1330;color:#fdf6ec;font-family:Kanit,system-ui,sans-serif}h2{margin:18px 0 6px;color:#eec65d}
.row{display:flex;flex-wrap:wrap;gap:10px}figure{margin:0;width:120px;text-align:center;font-size:11px}
.head{width:110px;height:110px;margin:auto;border-radius:50%;overflow:hidden;background:#fdf6ec}.head svg,.full svg{width:100%;height:100%}
.full{width:120px;height:180px;background:radial-gradient(circle at 50% 80%,#6b2f5f,#3a1840);border-radius:14px}.ch-mic{display:none}</style>${body}`;
writeFileSync(join(here, "../../../docs/prototypes/chibi-gallery.PROTOTYPE.html"), html);
console.log("gallery written");
