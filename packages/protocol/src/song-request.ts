import { z } from "zod";

export const MEDIA_SOURCES = [
  "midi",
  "local_audio",
  "local_video",
  "youtube",
] as const;

export const REQUEST_STATUSES = [
  "Pending",
  "Accepted",
  "Queued",
  "Preparing",
  "Ready",
  "Playing",
  "Completed",
  "Cancelled",
  "Failed",
] as const;

export const mediaSourceSchema = z.enum(MEDIA_SOURCES);
export const requestStatusSchema = z.enum(REQUEST_STATUSES);

export const songRequestSchema = z.object({
  requestId: z.string().uuid(),
  sessionId: z.string().uuid(),
  guestId: z.string().uuid(),
  singerName: z.string().min(1),
  songId: z.string().min(1),
  mediaSource: mediaSourceSchema,
  pitchAdj: z.number().int().min(-12).max(12),
  tempoAdj: z.number().min(0.5).max(2),
  timestamp: z.string().datetime({ offset: true }),
  status: requestStatusSchema,
  idempotencyKey: z.string().min(1),
});

export type MediaSource = z.infer<typeof mediaSourceSchema>;
export type RequestStatus = z.infer<typeof requestStatusSchema>;
export type SongRequest = z.infer<typeof songRequestSchema>;

export function parseSongRequest(input: unknown): SongRequest {
  return songRequestSchema.parse(input);
}

export function safeParseSongRequest(input: unknown) {
  return songRequestSchema.safeParse(input);
}
