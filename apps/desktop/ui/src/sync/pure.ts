// Pure logic for the LAN hub sync client. Nothing here touches the network,
// React, or localStorage, so it can be unit-tested independently once the
// desktop UI package gets a test runner.
import { parseAvatar, type Avatar } from "../avatars";
import { parseSetting, type HostSetting, type HostSettingsSnapshot } from "./settings";
import { midiPitch, songTempo, type QueueItem, type SongEntry } from "../useQueue";
import type { GuestControl, HostCommand } from "./api";

export type RequestMeta = {
  requestId?: string;
  singerName?: string;
};

export type GuestRequest = {
  id: string;
  singer_name: string;
  song_id: string;
  media_source: string;
  pitch_adj: number;
  /** Speed the guest asked for; the backend allows 0.5-2, we play 0.7-1.3. */
  tempo_adj?: number | string | null;
  extra?: { title?: string; avatar?: unknown } | null;
};

export type MediaItem = {
  request_id: string | null;
  title: string;
  artist: string | null;
  media_source: "midi" | "youtube";
  video_id: string | null;
  song_key: string | null;
  singer_name: string | null;
  pitch_adj: number;
};

export type Snapshot = {
  queue_version: number;
  now_playing: MediaItem | null;
  queue: MediaItem[];
  /** The desktop's current settings, for the tablet admin page (G7). */
  settings?: HostSettingsSnapshot;
};

export type Resolution =
  | { kind: "enqueue"; item: QueueItem }
  | { kind: "cancel"; reason: string };

export type CommandApplication = {
  queue: QueueItem[];
  advance: boolean;
  /** A guest's pause/resume/guide request for the song playing now. */
  guest?: Exclude<GuestControl, "end" | "key">;
  /** The key a guest wants for their song that plays now. */
  guestKey?: number;
  /** A tablet admin setting to apply (G7). */
  setting?: HostSetting;
};

const GUEST_CONTROLS: readonly GuestControl[] = ["pause", "resume", "guide_off", "guide_on", "end", "key"];

/** `guest_pause` → `pause`, or null when `type` is not a guest command. */
export function guestControl(type: unknown): GuestControl | null {
  if (typeof type !== "string" || !type.startsWith("guest_")) return null;
  const action = type.slice(6) as GuestControl;
  return GUEST_CONTROLS.includes(action) ? action : null;
}

/** Reject malformed command payloads before they can reach queue/playback code. */
export function parseHostCommand(value: unknown): HostCommand | null {
  if (!value || typeof value !== "object") return null;
  const command = value as Record<string, unknown>;
  const id = command.id;
  const type = command.type;
  const expectedVersion = command.expected_queue_version;
  if (
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id < 1 ||
    (type !== "skip" && type !== "remove" && type !== "move" && type !== "setting" && guestControl(type) === null) ||
    typeof expectedVersion !== "number" ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0
  ) {
    return null;
  }

  // A tablet setting carries its {key, value} and nothing else.
  if (type === "setting") {
    const setting = parseSetting(command.payload);
    if (!setting) return null;
    return { id, type, request_id: null, to_index: null, expected_queue_version: expectedVersion, setting };
  }

  const requestId = command.request_id;
  const toIndex = command.to_index;
  if (type === "skip") {
    if (requestId !== null && requestId !== undefined) return null;
    if (toIndex !== null && toIndex !== undefined) return null;
    return {
      id,
      type,
      request_id: null,
      to_index: null,
      expected_queue_version: expectedVersion,
    };
  }

  if (typeof requestId !== "string" || requestId.length === 0) return null;
  const guest = guestControl(type);
  if (guest) {
    if (toIndex !== null && toIndex !== undefined) return null;
    const key = (command.payload as { value?: unknown } | null | undefined)?.value;
    if (guest === "key" && !(typeof key === "number" && Number.isInteger(key) && Math.abs(key) <= 6)) return null;
    return {
      ...(guest === "key" ? { key: key as number } : {}),
      id,
      type: `guest_${guest}`,
      request_id: requestId,
      to_index: null,
      expected_queue_version: expectedVersion,
    };
  }
  if (type === "remove") {
    if (toIndex !== null && toIndex !== undefined) return null;
    return {
      id,
      type,
      request_id: requestId,
      to_index: null,
      expected_queue_version: expectedVersion,
    };
  }

  if (
    typeof toIndex !== "number" ||
    !Number.isSafeInteger(toIndex) ||
    toIndex < 0
  ) {
    return null;
  }
  return {
    id,
    type: "move",
    request_id: requestId,
    to_index: toIndex,
    expected_queue_version: expectedVersion,
  };
}

/** Applies one admin command without touching network, React, or playback. */
export function applyHostCommand(
  command: HostCommand,
  queue: QueueItem[],
  nowPlaying: QueueItem | null,
): CommandApplication {
  if (command.type === "setting") {
    return command.setting ? { queue, advance: false, setting: command.setting } : { queue, advance: false };
  }
  if (command.type === "skip") {
    return { queue, advance: nowPlaying !== null };
  }

  if (!command.request_id) return { queue, advance: false };

  // A guest controls only their own song; its key also while it waits.
  const guest = guestControl(command.type);
  if (guest === "key") {
    const pitch = command.key ?? 0;
    if (nowPlaying?.requestId === command.request_id) return { queue, advance: false, guestKey: pitch };
    const waits = queue.some((item) => item.requestId === command.request_id);
    return {
      queue: waits ? queue.map((item) => (item.requestId === command.request_id ? { ...item, pitch } : item)) : queue,
      advance: false,
    };
  }
  if (guest) {
    if (nowPlaying?.requestId !== command.request_id) return { queue, advance: false };
    if (guest === "end") return { queue, advance: true };
    return { queue, advance: false, guest };
  }

  const index = queue.findIndex(
    (item) => item.requestId === command.request_id || item.localId === command.request_id,
  );
  if (index < 0) return { queue, advance: false };

  if (command.type === "remove") {
    return {
      queue: queue.filter((_, itemIndex) => itemIndex !== index),
      advance: false,
    };
  }

  const reordered = queue.slice();
  const [item] = reordered.splice(index, 1);
  const target = Math.min(command.to_index ?? 0, reordered.length);
  reordered.splice(target, 0, item);
  return { queue: reordered, advance: false };
}

const YOUTUBE_ID = /^[\w-]{11}$/;

/** The opaque `folder/id` string the backend uses as a MIDI song id. */
export function songId(song: Pick<SongEntry, "folder" | "id">): string {
  return `${song.folder}/${song.id}`;
}

/** Builds the lookup map used to resolve a pending MIDI request. */
export function buildCatalog(songs: SongEntry[]): Map<string, SongEntry> {
  const catalog = new Map<string, SongEntry>();
  for (const song of songs) {
    if (song.playable) catalog.set(songId(song), song);
  }
  return catalog;
}

function avatarOf(request: GuestRequest): { avatar?: Avatar } {
  const avatar = parseAvatar(request.extra?.avatar);
  return avatar ? { avatar } : {};
}

/**
 * Resolves one pending guest request against the local catalog.
 *
 * A MIDI request is cancellable when its `folder/id` is not in the catalog;
 * a YouTube request needs no lookup because the guest already sent a video id.
 */
export function resolveRequest(
  request: GuestRequest,
  catalog: Map<string, SongEntry>,
): Resolution {
  if (request.media_source === "youtube") {
    if (!YOUTUBE_ID.test(request.song_id)) {
      return { kind: "cancel", reason: "invalid_youtube_id" };
    }
    return {
      kind: "enqueue",
      item: {
        kind: "youtube",
        videoId: request.song_id,
        title: request.extra?.title?.trim() || request.song_id,
        pitch: midiPitch(request.pitch_adj),
        tempo: songTempo(request.tempo_adj),
        requestId: request.id,
        singerName: request.singer_name,
        ...avatarOf(request),
      },
    };
  }

  if (request.media_source !== "midi") {
    return { kind: "cancel", reason: "unsupported_media_source" };
  }

  const song = catalog.get(request.song_id);
  if (!song) {
    return { kind: "cancel", reason: "song_not_found" };
  }

  return {
    kind: "enqueue",
    item: {
      kind: "midi",
      ...song,
      pitch: midiPitch(request.pitch_adj),
      tempo: songTempo(request.tempo_adj),
      requestId: request.id,
      singerName: request.singer_name,
      ...avatarOf(request),
    },
  };
}

export type LibraryChunk = {
  upload_id: string;
  chunk: number;
  total: number;
  items: { song_id: string; title: string; artist: string | null }[];
};

/** Splits the local catalog into the backend's <=5000-item library chunks. */
export function buildLibraryChunks(
  uploadId: string,
  songs: SongEntry[],
  size = 5000,
): LibraryChunk[] {
  const items = songs
    .filter((song) => song.playable)
    .map((song) => ({
      song_id: songId(song),
      // The server rejects a whole chunk for one empty or over-long title,
      // and a few NCN files have no title: fall back to the song number.
      title: (song.title.trim() || song.id).slice(0, 255),
      artist: song.artist.trim().slice(0, 255) || null,
    }));
  if (items.length === 0) return [];
  const chunks: LibraryChunk[] = [];
  for (let start = 0; start < items.length; start += size) {
    const chunkItems = items.slice(start, start + size);
    chunks.push({
      upload_id: uploadId,
      chunk: chunks.length,
      total: Math.ceil(items.length / size),
      items: chunkItems,
    });
  }
  return chunks;
}

/** Maps a locally queued item to the snapshot `Item` shape the hub expects. */
export function toMediaItem(item: QueueItem): MediaItem {
  const requestId = item.requestId ?? item.localId ?? null;
  const singer = item.singerName ?? null;
  if (item.kind === "youtube") {
    return {
      request_id: requestId,
      title: item.title,
      artist: null,
      media_source: "youtube",
      video_id: item.videoId,
      song_key: null,
      singer_name: singer,
      pitch_adj: midiPitch(item.pitch),
    };
  }
  return {
    request_id: requestId,
    title: item.title,
    artist: item.artist || null,
    media_source: "midi",
    video_id: null,
    song_key: null,
    singer_name: singer,
    pitch_adj: midiPitch(item.pitch),
  };
}

export function buildSnapshot(
  queue: QueueItem[],
  nowPlaying: QueueItem | null,
  queueVersion: number,
  settings?: HostSettingsSnapshot,
): Snapshot {
  return {
    queue_version: Math.max(0, Math.floor(queueVersion)),
    now_playing: nowPlaying ? toMediaItem(nowPlaying) : null,
    queue: queue.slice(0, 200).map(toMediaItem),
    ...(settings ? { settings } : {}),
  };
}

export const MAX_CONFLICT_RETRIES = 1;

/**
 * Version-conflict policy: retry once on a 409, then give up on that request.
 * `attempt` is the number of retries already spent.
 */
export function shouldRetryConflict(status: number, attempt: number): boolean {
  return status === 409 && attempt < MAX_CONFLICT_RETRIES;
}

/**
 * A stable string used to detect queue/now-playing changes for snapshots.
 * Without the version: that grows with every push, which would make every
 * push look like a change and send the next one at once.
 */
export function snapshotSignature(snapshot: Snapshot): string {
  return JSON.stringify({ ...snapshot, queue_version: 0 });
}
