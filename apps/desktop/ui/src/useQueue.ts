import { useEffect, useRef, useState } from "react";
import { youtubeId } from "./youtube";
import type { Avatar } from "./avatars";

export type SongEntry = {
  folder: string;
  id: string;
  title: string;
  artist: string;
  lyr: string;
  cur: string;
  playable: boolean;
};
// Optional guest-request metadata carried by items that came from the LAN
// hub's sync loop. Local items leave these undefined, so the queue model
// itself is unchanged.
export type RequestMeta = {
  requestId?: string;
  /** A uuid the host gives its own songs, so the admin page can remove or move them. */
  localId?: string;
  singerName?: string;
  /** The singer's avatar from the request (avatars.ts). */
  avatar?: Avatar;
};
// `tempo` is the playback speed, a fraction of the song's own tempo; items
// saved before it existed have none and play at 1.
export type QueueItem =
  | ({ kind: "midi"; pitch: number; tempo?: number } & SongEntry & RequestMeta)
  | ({ kind: "youtube"; videoId: string; title: string; pitch?: number; tempo?: number } & RequestMeta);

/** Whether two queue items are the same request for the same song, even as different objects. */
export function sameQueueSong(a: QueueItem, b: QueueItem) {
  if (a.kind !== b.kind || a.requestId !== b.requestId) return false;
  return a.kind === "midi" && b.kind === "midi"
    ? a.folder === b.folder && a.id === b.id
    : a.kind === "youtube" && b.kind === "youtube" && a.videoId === b.videoId;
}

export function label(item: QueueItem) {
  return item.kind === "midi"
    ? `${item.title} - ${item.artist}`
    : `YouTube: ${item.title}`;
}

export function midiPitch(value: number | undefined) {
  return Math.max(-6, Math.min(6, Math.round(value ?? 0)));
}

export const TEMPO_MIN = 0.7;
export const TEMPO_MAX = 1.3;
export const TEMPO_STEP = 0.05;

/**
 * A playback speed in `TEMPO_MIN..TEMPO_MAX`, on the 5% grid. Accepts the
 * string a decimal column comes back as (a guest's `tempo_adj` is "1.25").
 */
export function songTempo(value: number | string | null | undefined) {
  const speed = Number(value ?? 1);
  if (!Number.isFinite(speed)) return 1;
  const clamped = Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, speed));
  return Math.round(clamped / TEMPO_STEP) / Math.round(1 / TEMPO_STEP);
}

export function tempoLabel(tempo: number) {
  return `${Math.round(tempo * 100)}%`;
}


// The queue survives a restart of the app.
/** Gives a host-added song its own id; guest requests already carry one. */
function withLocalId(item: QueueItem): QueueItem {
  return item.requestId || item.localId ? item : { ...item, localId: crypto.randomUUID() };
}

function storedQueue(): QueueItem[] {
  try {
    const value = JSON.parse(localStorage.getItem("queue") ?? "[]");
    return Array.isArray(value) ? value.map(withLocalId) : [];
  } catch {
    return [];
  }
}

export function useQueue(params: {
  playing: boolean;
  video: boolean;
  starting: React.RefObject<boolean>;
  play: (item: QueueItem, options?: { youtubeHandoff?: boolean; keepYouTubeUntilReady?: boolean; youtubeFade?: Promise<void>; skipStop?: boolean }) => Promise<void>;
  stop: () => Promise<void>;
  setMessage: (message: string) => void;
  /** "Hold the queue": when the current song ends, rest on the idle screen. */
  held: React.RefObject<boolean>;
}) {
  const { playing, video, starting, play, stop, setMessage, held } = params;
  const [queue, setQueue] = useState<QueueItem[]>(storedQueue);
  const [link, setLink] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  useEffect(() => localStorage.setItem("queue", JSON.stringify(queue)), [queue]);
  const queueRef = useRef(queue);

  // The ref changes immediately; a song ending right now sees the new queue.
  function updateQueue(change: (items: QueueItem[]) => QueueItem[]) {
    queueRef.current = change(queueRef.current);
    setQueue(queueRef.current);
  }

  // Starts the first queued song, or stops when the queue is empty.
  async function next(options?: { youtubeHandoff?: boolean; keepYouTubeUntilReady?: boolean; youtubeFade?: Promise<void>; skipStop?: boolean; fade?: boolean }) {
    if (starting.current) return;
    // Queue held: the song that ended was the last one; wait on the idle screen.
    if (held.current) return stop();
    const [item, ...rest] = queueRef.current;
    if (!item) return stop();
    updateQueue(() => rest);
    await play(item, options);
  }

  // Appends requests resolved by the LAN sync loop. Drops any item whose
  // request id is already queued, so a re-poll while a PATCH was retrying
  // can never duplicate a guest request.
  function appendRequested(items: QueueItem[]) {
    if (items.length === 0) return;
    updateQueue((current) => {
      const seen = new Set(
        current.map((item) => item.requestId).filter((id): id is string => !!id),
      );
      const fresh = items.filter(
        (item) => !item.requestId || !seen.has(item.requestId),
      );
      return fresh.length > 0 ? [...current, ...fresh] : current;
    });
    // Nothing playing: start the guest's song right away, as the host would.
    if (!playing && !video && !starting.current && !held.current) void next();
  }

  function reserve(item: QueueItem) {
    const idle = !playing && !video && !starting.current && !held.current;
    if (idle && queueRef.current.length === 0) {
      play(item);
    } else {
      updateQueue((current) => [...current, withLocalId(item)]);
      setMessage(`จองแล้ว: ${label(item)}`);
    }
  }

  function reserveLink() {
    const videoId = youtubeId(link);
    if (!videoId) {
      setMessage("ลิงก์ YouTube ไม่ถูกต้อง");
      return;
    }
    reserve({ kind: "youtube", videoId, title: linkTitle.trim() || videoId });
    setLink("");
    setLinkTitle("");
  }

  return {
    queue,
    queueRef,
    updateQueue,
    next,
    reserve,
    appendRequested,
    reserveLink,
    link,
    setLink,
    linkTitle,
    setLinkTitle,
  };
}
