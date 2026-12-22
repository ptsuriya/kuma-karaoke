import { describe, expect, it, vi } from "vitest";

describe("introForChrome", () => {
  it("carries every intro rule, and clears the screen when empty", async () => {
    vi.stubGlobal("document", { documentElement: {} });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#123456" }));
    const { introForChrome } = await import("./introForChrome");
    const script = introForChrome("<p>x</p>");
    for (const part of [".intro-screen {", ".intro-rays {", "conic-gradient", ".pose-sing .ch-mic", "@keyframes ch-jump {", "@keyframes intro-spin"]) {
      expect(script).toContain(part);
    }
    // The page's reset must not outrank the rules it carries (it once moved the rays off screen).
    expect(script).toContain(":where(#kuma-intro *)");
    expect(script).not.toContain(".mixer-");
    expect(introForChrome("")).toContain("remove()");
  });
});
