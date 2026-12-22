import { describe, expect, it } from "vitest";
import type { QueueItem } from "../useQueue";
import { applyHostCommand, buildSnapshot, parseHostCommand, snapshotSignature, toMediaItem } from "./pure";

const clip = { kind: "youtube", videoId: "abcdefghijk", title: "a", pitch: 0, requestId: "r1" } as QueueItem;
const key = (value: unknown) =>
  parseHostCommand({ id: 1, type: "guest_key", request_id: "r1", to_index: null, expected_queue_version: 0, payload: { value } });

describe("a guest's key change", () => {
  it("changes a waiting song in place and reports it to the phones", () => {
    const { queue, guestKey } = applyHostCommand(key(-2)!, [clip], null);
    expect(guestKey).toBeUndefined();
    expect(toMediaItem(queue[0]).pitch_adj).toBe(-2);
  });
  it("goes to the player when that song plays", () => {
    expect(applyHostCommand(key(3)!, [], clip).guestKey).toBe(3);
  });
  it("leaves other songs alone and refuses keys out of range", () => {
    const other = { ...clip, requestId: "r2" } as QueueItem;
    const queue = [other];
    expect(applyHostCommand(key(3)!, queue, other).queue).toBe(queue);
    expect(applyHostCommand(key(3)!, queue, other).guestKey).toBeUndefined();
    expect(key(7)).toBeNull();
    expect(key(undefined)).toBeNull();
  });
});

it("does not see its own version number as a change", () => {
  expect(snapshotSignature(buildSnapshot([clip], null, 1))).toBe(snapshotSignature(buildSnapshot([clip], null, 2)));
  expect(snapshotSignature(buildSnapshot([clip], null, 1))).not.toBe(snapshotSignature(buildSnapshot([], clip, 1)));
});
