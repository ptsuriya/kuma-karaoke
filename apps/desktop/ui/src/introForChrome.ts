// The "pass the mic" screen inside the Chrome window. It is the app's own
// markup and styles, copied into the stage page, so the two cannot drift.
import appCss from "./App.css?raw";

const VARS = ["gold", "bark", "cream", "white", "terra-deep", "stage", "on-stage", "sung", "honey", "sand", "ease"];

/** The intro's own rules, from the stylesheet's source: reading them back from the page loses some. */
function introCss(): string {
  const rules: string[] = [];
  let depth = 0;
  let start = 0;
  const source = appCss.replace(/\/\*[\s\S]*?\*\//g, "");
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}" && --depth === 0) {
      const rule = source.slice(start, i + 1).trim();
      start = i + 1;
      if (/^(\.(intro|avatar-badge|pose)-?|@keyframes (intro|ch)-)/.test(rule)) rules.push(rule);
    }
  }
  return rules.join("\n");
}

/** Script for the stage page: shows `html` over the clip, or clears it when empty. */
export function introForChrome(html: string): string {
  if (!html) return `document.getElementById("kuma-intro")?.remove(); true`;
  const root = getComputedStyle(document.documentElement);
  const vars = VARS.map((name) => `--${name}:${root.getPropertyValue(`--${name}`)}`).join(";");
  const content = `<style>:where(#kuma-intro *){box-sizing:border-box;margin:0}${introCss()}</style>${html}`;
  return `(() => {
    document.getElementById("kuma-intro")?.remove();
    const box = document.createElement("div");
    box.id = "kuma-intro";
    box.style.cssText = ${JSON.stringify(`position:fixed;inset:0;z-index:50;${vars}`)};
    box.innerHTML = ${JSON.stringify(content)};
    document.body.append(box);
    return true;
  })()`;
}
