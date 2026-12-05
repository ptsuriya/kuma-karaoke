import { z } from "zod";

export const eventSchema = z.object({
  eventId: z.string().uuid(),
  sessionId: z.string().uuid(),
  seq: z.number().int().nonnegative(),
  queueVersion: z.number().int().nonnegative(),
  type: z.string().min(1),
  payload: z.unknown(),
  origin: z.enum(["remote", "host"]),
  sentAt: z.string().datetime({ offset: true }),
});

export type Event = z.infer<typeof eventSchema>;

// Ack is a union of two shapes: ack by eventId or ack by seq.
// At least one identifier is always present by construction.
export const ackByEventIdSchema = z.object({
  eventId: z.string().uuid(),
});

export const ackBySeqSchema = z.object({
  seq: z.number().int().nonnegative(),
});

export const ackSchema = z.union([ackByEventIdSchema, ackBySeqSchema]);

export type AckByEventId = z.infer<typeof ackByEventIdSchema>;
export type AckBySeq = z.infer<typeof ackBySeqSchema>;
export type Ack = z.infer<typeof ackSchema>;

export const commandSchema = z.object({
  commandId: z.string().uuid(),
  sessionId: z.string().uuid(),
  expectedQueueVersion: z.number().int().nonnegative(),
  type: z.string().min(1),
  payload: z.unknown(),
  issuedAt: z.string().datetime({ offset: true }),
});

export type Command = z.infer<typeof commandSchema>;

export function isStale(command: Command, currentQueueVersion: number): boolean {
  return command.expectedQueueVersion !== currentQueueVersion;
}

/**
 * Returns true if evt.eventId is new (not in seenIds) and adds it to seenIds.
 * Returns false if already seen and does NOT mutate seenIds in that case.
 * The mutating-on-new-only behavior lets callers use the boolean as the
 * "should process" signal without a separate membership check.
 */
export function dedupe(seenIds: Set<string>, evt: Event): boolean {
  if (seenIds.has(evt.eventId)) {
    return false;
  }
  seenIds.add(evt.eventId);
  return true;
}

/**
 * Returns the highest seq seen across lastSeq and all events.
 * This is the high-water mark to persist; it is NOT the last array element,
 * because events may arrive out of order.
 */
export function nextCursor(lastSeq: number, events: Event[]): number {
  let max = lastSeq;
  for (const evt of events) {
    if (evt.seq > max) {
      max = evt.seq;
    }
  }
  return max;
}
