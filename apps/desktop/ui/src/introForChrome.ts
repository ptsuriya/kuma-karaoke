// The "pass the mic" screen inside the Chrome window. It is the app's own
// markup and styles, copied into the stage page, so the two cannot drift.

const VARS = ["gold", "bark", "cream", "white", "terra-deep", "stage", "on-stage", "sung", "honey", "sand", "ease"];

function introCss(): string {
  const rules: string[] = [];
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      const name = rule instanceof CSSStyleRule ? rule.selectorText : rule instanceof CSSKeyframesRule ? rule.name : "";
      if (/(^|[\s.,])(intro|avatar-badge|ch|pose)(-|\b)/.test(name)) rules.push(rule.cssText);
    }
  }
  return rules.join("\n");
}

/** Script for the stage page: shows `html` over the clip, or clears it when empty. */
export function introForChrome(html: string): string {
  if (!html) return `document.getElementById("kuma-intro")?.remove(); true`;
  const root = getComputedStyle(document.documentElement);
  const vars = VARS.map((name) => `--${name}:${root.getPropertyValue(`--${name}`)}`).join(";");
  const content = `<style>#kuma-intro *{box-sizing:border-box;margin:0}${introCss()}</style>${html}`;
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
