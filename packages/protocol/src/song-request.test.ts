import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { songRequestSchema } from "./song-request.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

function fixtureFiles(kind: "valid" | "invalid"): string[] {
  return readdirSync(join(fixturesDir, kind))
    .filter((name) => name.endsWith(".json"))
    .sort();
}

function loadFixture(kind: "valid" | "invalid", name: string): unknown {
  return JSON.parse(readFileSync(join(fixturesDir, kind, name), "utf8"));
}

describe("valid fixtures", () => {
  const files = fixtureFiles("valid");

  it("has at least three fixtures with distinct media sources", () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
    const sources = files.map(
      (name) => (loadFixture("valid", name) as { mediaSource: string }).mediaSource,
    );
    expect(new Set(sources).size).toBeGreaterThanOrEqual(3);
  });

  it.each(files)("%s parses", (name) => {
    const result = songRequestSchema.safeParse(loadFixture("valid", name));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});

describe("invalid fixtures", () => {
  const files = fixtureFiles("invalid");

  it("has at least three fixtures", () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
  });

  it.each(files)("%s is rejected", (name) => {
    const result = songRequestSchema.safeParse(loadFixture("invalid", name));
    expect(result.success).toBe(false);
    expect(() => songRequestSchema.parse(loadFixture("invalid", name))).toThrow();
  });
});
