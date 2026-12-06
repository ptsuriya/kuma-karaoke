import { useEffect, useRef, useState } from "react";
import { youtubeId } from "./youtube";

export type SongEntry = {
  folder: string;
  id: string;
  title: string;
  artist: string;
  lyr: string;
  cur: string;
  playable: boolean;
};
export type QueueItem =
  | ({ kind: "midi"; pitch: number } & SongEntry)
  | { kind: "youtube"; videoId: string; title: string };

export function label(item: QueueItem) {
  return item.kind === "midi"
    ? `${item.title} - ${item.artist}`
    : `YouTube: ${item.title}`;
}

export function midiPitch(value: number | undefined) {
  return Math.max(-6, Math.min(6, Math.round(value ?? 0)));
}

// The queue survives a restart of the app.
function storedQueue(): QueueItem[] {
  try {
    const value = JSON.parse(localStorage.getItem("queue") ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function useQueue(params: {
  playing: boolean;
  video: boolean;
  starting: React.RefObject<boolean>;
  play: (item: QueueItem) => Promise<void>;
  stop: () => Promise<void>;
  setMessage: (message: string) => void;
}) {
  const { playing, video, starting, play, stop, setMessage } = params;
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
  async function next() {
    if (starting.current) return;
    const [item, ...rest] = queueRef.current;
    if (!item) return stop();
    updateQueue(() => rest);
    await play(item);
  }

  function reserve(item: QueueItem) {
    const idle = !playing && !video && !starting.current;
    if (idle && queueRef.current.length === 0) {
      play(item);
    } else {
      updateQueue((current) => [...current, item]);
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
    reserveLink,
    link,
    setLink,
    linkTitle,
    setLinkTitle,
  };
}
