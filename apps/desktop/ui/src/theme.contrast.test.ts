// Every theme must stay readable (docs/design/UI-REVIEW-2026-12.md, P0-1/P0-2).
import { describe, expect, it } from "vitest";
import { contrast, mix, paletteToTokens, THEME_PRESETS } from "./theme";

describe("theme contrast", () => {
  for (const preset of THEME_PRESETS) {
    it(`${preset.id}: quiet and warning text reach 4.5:1, sung lyrics stand out`, () => {
      const p = preset.palette;
      const t = paletteToTokens(p);
      expect(contrast(t["--clay"], t["--white"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--amber-deep"], mix(p.bg, p.highlight ?? p.accent, 0.28))).toBeGreaterThanOrEqual(4.5);
      // Sung against the unsung (on-stage) text, and against the stage itself.
      expect(contrast(t["--sung"], p.onStage)).toBeGreaterThanOrEqual(2);
      expect(contrast(t["--sung"], p.stage)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
