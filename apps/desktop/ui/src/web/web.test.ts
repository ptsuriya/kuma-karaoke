import { describe, expect, it } from "vitest";
import type { QueueItem } from "../useQueue";
import { atLeast, extensionEq } from "./kumaKey";
import { itemOf, type SoundingSong } from "./resume";

const song = (id: string, extra = {}) =>
  ({ kind: "midi", folder: "A", id, title: id, artist: "", pitch: 0, ...extra }) as unknown as QueueItem;
const sounding = (id: string): SoundingSong => ({
  info: { title: "T", artist: "B", generation: 3, start_offset: 0 },
  song: { folder: "A", id, pitch: 2, speed: 1 },
  paused: false,
  seconds: 10,
});

describe("carrying on after a reload", () => {
  it("keeps the singer of the song that was playing", () => {
    const last = song("1", { singerName: "Fah", pitch: 3 });
    expect(itemOf(sounding("1"), last, [song("2")])).toEqual({ item: last, queue: [song("2")] });
  });
  it("takes the next song out of the queue when the app moved on alone", () => {
    const next = song("2", { requestId: "r" });
    expect(itemOf(sounding("2"), song("1"), [next, song("3")])).toEqual({ item: next, queue: [song("3")] });
  });
  it("still shows a song nobody remembers", () => {
    const { item, queue } = itemOf(sounding("9"), null, [song("2")]);
    expect(item).toMatchObject({ kind: "midi", id: "9", title: "T", pitch: 2 });
    expect(queue).toHaveLength(1);
  });
});

describe("the KUMA Key extension", () => {
  it("compares versions by number", () => {
    expect(atLeast("1.10.0", "1.4.0")).toBe(true);
    expect(atLeast("1.2.0", "1.4.0")).toBe(false);
    expect(atLeast(null, "1.0.0")).toBe(false);
  });
  it("folds ten bands into what the version has, within 8 dB", () => {
    const gains = [12, 12, 12, 0, 0, 0, 0, 0, -4, -4];
    expect(extensionEq(gains, "1.4.0")).toEqual({ low: 8, lowMid: 0, mid: 0, highMid: 0, high: -4 });
    expect(Object.keys(extensionEq(gains, "1.2.0"))).toEqual(["low", "mid", "high"]);
  });
});
