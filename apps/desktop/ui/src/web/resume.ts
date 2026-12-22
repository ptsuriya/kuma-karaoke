// What was playing when the console page was closed or reloaded, so that it
// carries on. The desktop app knows the MIDI song; a clip is remembered here.
import type { StageVideo } from "../components/Stage";
import type { QueueItem } from "../useQueue";

type MidiItem = QueueItem & { kind: "midi" };
export type SoundingSong = {
  info: { title: string; artist: string; generation: number; start_offset: number };
  song: { folder?: string; id?: string; pitch?: number; speed?: number | null } | null;
  paused: boolean;
  seconds: number;
};
export type Resume = {
  midi?: { info: unknown; item: MidiItem; paused: boolean; now: number };
  video?: StageVideo;
};

const ITEM = "web.playing";
const CLIP = "web.clip";
/** A clip left longer ago than this is over; the queue goes on instead. */
const CLIP_FRESH_MS = 90_000;

export let resume: Resume = {};

function read<T>(name: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(name) ?? "null") as T | null;
  } catch {
    return null;
  }
}

/** The queue entry of the song that sounds: the one last played, or the next one the app moved on to by itself. */
export function itemOf(sounding: SoundingSong, last: QueueItem | null, queue: QueueItem[]) {
  const { song, info } = sounding;
  const matches = (item: QueueItem | null | undefined): item is MidiItem =>
    item?.kind === "midi" && item.folder === song?.folder && item.id === song?.id;
  if (matches(last)) return { item: last, queue };
  if (matches(queue[0])) return { item: queue[0], queue: queue.slice(1) };
  const item = {
    kind: "midi",
    folder: song?.folder ?? "",
    id: song?.id ?? "",
    title: info.title,
    artist: info.artist,
    pitch: song?.pitch ?? 0,
    tempo: song?.speed ?? 1,
  } as MidiItem;
  return { item, queue };
}

/** Reads what to carry on with. Call before the console is drawn. */
export function prepareResume(sounding: SoundingSong | null) {
  resume = {};
  if (sounding) {
    const found = itemOf(sounding, read<QueueItem>(ITEM), read<QueueItem[]>("queue") ?? []);
    localStorage.setItem("queue", JSON.stringify(found.queue));
    resume.midi = {
      info: sounding.info,
      item: found.item,
      paused: sounding.paused,
      now: sounding.seconds + sounding.info.start_offset,
    };
    return;
  }
  const clip = read<{ video: StageVideo; at: number; paused: boolean; saved: number }>(CLIP);
  if (clip && Date.now() - clip.saved < CLIP_FRESH_MS) {
    resume.video = { ...clip.video, run: Date.now(), rampOnReady: false, startAt: clip.at, startPaused: clip.paused };
  }
}

export function rememberSong(item: QueueItem | null) {
  if (item) localStorage.setItem(ITEM, JSON.stringify(item));
  else localStorage.removeItem(ITEM);
}

export function rememberClip(video: StageVideo | null, at: number, paused: boolean) {
  if (video) localStorage.setItem(CLIP, JSON.stringify({ video, at, paused, saved: Date.now() }));
  else localStorage.removeItem(CLIP);
}
