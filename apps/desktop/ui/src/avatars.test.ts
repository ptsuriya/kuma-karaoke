import { describe, expect, it } from "vitest";
import { parseAvatar } from "./avatars";
import { resolveRequest } from "./sync/pure";

describe("avatars", () => {
  it("accepts the three kinds and drops anything else", () => {
    expect(parseAvatar({ kind: "preset", id: "bear" })).toEqual({ kind: "preset", id: "bear" });
    expect(parseAvatar({ kind: "mystery" })).toEqual({ kind: "mystery" });
    expect(parseAvatar({ kind: "photo", data: "data:image/jpeg;base64,AAAA" })).toEqual({
      kind: "photo",
      data: "data:image/jpeg;base64,AAAA",
    });
    expect(parseAvatar({ kind: "preset", id: "nope" })).toBeNull();
    expect(parseAvatar({ kind: "photo", data: "javascript:alert(1)" })).toBeNull();
    expect(parseAvatar({ kind: "photo", data: `data:image/jpeg;base64,${"A".repeat(70_000)}` })).toBeNull();
    expect(parseAvatar("bear")).toBeNull();
  });

  it("carries a request's avatar into the queue item", () => {
    const resolved = resolveRequest(
      {
        id: "r1",
        singer_name: "ต้น",
        song_id: "dQw4w9WgXcQ",
        media_source: "youtube",
        pitch_adj: 0,
        extra: { title: "เพลง", avatar: { kind: "preset", id: "fox" } },
      },
      new Map(),
    );
    expect(resolved.kind === "enqueue" && resolved.item.avatar).toEqual({ kind: "preset", id: "fox" });
  });
});
