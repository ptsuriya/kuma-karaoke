import { describe, expect, it } from "vitest";
import {
  ackSchema,
  commandSchema,
  dedupe,
  eventSchema,
  isStale,
  nextCursor,
  type Command,
  type Event,
} from "./sync.js";

const baseEvent: Event = {
  eventId: "11111111-1111-4111-8111-111111111111",
  sessionId: "22222222-2222-4222-8222-222222222222",
  seq: 1,
  queueVersion: 0,
  type: "queue.updated",
  payload: { item: "a" },
  origin: "remote",
  sentAt: "2026-12-05T10:00:00.000Z",
};

const baseCommand: Command = {
  commandId: "33333333-3333-4333-8333-333333333333",
  sessionId: "22222222-2222-4222-8222-222222222222",
  expectedQueueVersion: 2,
  type: "queue.accept",
  payload: { requestId: "44444444-4444-4444-8444-444444444444" },
  issuedAt: "2026-12-05T10:01:00.000Z",
};

describe("eventSchema", () => {
  it("parses a valid event", () => {
    const result = eventSchema.safeParse(baseEvent);
    expect(result.success).toBe(true);
  });

  it("rejects bad uuid", () => {
    const result = eventSchema.safeParse({ ...baseEvent, eventId: "not-a-uuid" });
    expect(result.success).toBe(false);
  });

  it("rejects negative seq", () => {
    const result = eventSchema.safeParse({ ...baseEvent, seq: -1 });
    expect(result.success).toBe(false);
  });

  it("rejects missing field", () => {
    const { type: _type, ...missingType } = baseEvent;
    const result = eventSchema.safeParse(missingType);
    expect(result.success).toBe(false);
  });

  it("rejects invalid origin", () => {
    const result = eventSchema.safeParse({ ...baseEvent, origin: "guest" });
    expect(result.success).toBe(false);
  });
});

describe("ackSchema", () => {
  it("parses ack by eventId", () => {
    const result = ackSchema.safeParse({ eventId: baseEvent.eventId });
    expect(result.success).toBe(true);
  });

  it("parses ack by seq", () => {
    const result = ackSchema.safeParse({ seq: 42 });
    expect(result.success).toBe(true);
  });

  it("rejects ack with neither eventId nor seq", () => {
    const result = ackSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejects ack with bad eventId", () => {
    const result = ackSchema.safeParse({ eventId: "nope" });
    expect(result.success).toBe(false);
  });

  it("rejects ack with negative seq", () => {
    const result = ackSchema.safeParse({ seq: -5 });
    expect(result.success).toBe(false);
  });
});

describe("commandSchema", () => {
  it("parses a valid command", () => {
    const result = commandSchema.safeParse(baseCommand);
    expect(result.success).toBe(true);
  });

  it("rejects bad uuid", () => {
    const result = commandSchema.safeParse({
      ...baseCommand,
      commandId: "bad",
    });
    expect(result.success).toBe(false);
  });

  it("rejects negative expectedQueueVersion", () => {
    const result = commandSchema.safeParse({
      ...baseCommand,
      expectedQueueVersion: -1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects missing field", () => {
    const { sessionId: _sessionId, ...missingSessionId } = baseCommand;
    const result = commandSchema.safeParse(missingSessionId);
    expect(result.success).toBe(false);
  });
});

describe("isStale", () => {
  it("returns true when versions differ", () => {
    expect(isStale(baseCommand, 3)).toBe(true);
    expect(isStale(baseCommand, 1)).toBe(true);
  });

  it("returns false when versions are equal", () => {
    expect(isStale(baseCommand, 2)).toBe(false);
  });
});

describe("dedupe", () => {
  it("returns true for a new id and adds it to the set", () => {
    const seen = new Set<string>();
    const result = dedupe(seen, baseEvent);
    expect(result).toBe(true);
    expect(seen.has(baseEvent.eventId)).toBe(true);
  });

  it("returns false for a duplicate id and does not mutate set", () => {
    const seen = new Set<string>([baseEvent.eventId]);
    const sizeBefore = seen.size;
    const result = dedupe(seen, baseEvent);
    expect(result).toBe(false);
    expect(seen.size).toBe(sizeBefore);
  });

  it("partitions a batch with one duplicate id in the middle", () => {
    const e1 = { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", seq: 1 };
    const e2 = { ...baseEvent, eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", seq: 2 };
    const e3dup = { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", seq: 3 };
    const e4 = { ...baseEvent, eventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", seq: 4 };
    const seen = new Set<string>();
    const accepted: Event[] = [];
    for (const evt of [e1, e2, e3dup, e4]) {
      if (dedupe(seen, evt)) accepted.push(evt);
    }
    expect(accepted.map((e) => e.eventId)).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ]);
    expect(seen.size).toBe(3);
  });
});

describe("nextCursor", () => {
  it("returns highest seq across lastSeq and out-of-order events", () => {
    const events: Event[] = [
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", seq: 7 },
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", seq: 6 },
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3", seq: 9 },
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4", seq: 8 },
    ];
    expect(nextCursor(5, events)).toBe(9);
  });

  it("returns lastSeq when events are empty", () => {
    expect(nextCursor(5, [])).toBe(5);
  });

  it("returns lastSeq when all events are older", () => {
    const events: Event[] = [
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", seq: 2 },
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", seq: 3 },
    ];
    expect(nextCursor(5, events)).toBe(5);
  });

  it("handles lastSeq of 0", () => {
    const events: Event[] = [
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", seq: 0 },
      { ...baseEvent, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", seq: 2 },
    ];
    expect(nextCursor(0, events)).toBe(2);
  });
});
