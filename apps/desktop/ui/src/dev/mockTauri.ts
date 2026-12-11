// Development only: stands in for the Rust side when the UI runs in a plain
// browser (`npm run dev` without Tauri), so layout and flows can be checked.
// main.tsx loads this only under `import.meta.env.DEV` and only when the
// Tauri bridge is absent, so it never ships in a build. Song titles and lyric
// lines below are invented placeholders, not real songs.
//
// The TV stage window: open `?view=stage` in a second tab (or press T, which
// opens one). Stage messages go over a BroadcastChannel instead of Tauri
// events, and the console tab shares its song clock so the stage tab can
// answer `position` itself, as the real stage window does.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { StageBus } from "../stage/bus";

const isStage = new URLSearchParams(window.location.search).get("view") === "stage";

const busChannel = new BroadcastChannel("kuma-mock-stage-bus");
const busHandlers = new Map<string, Set<(payload: unknown) => void>>();
busChannel.onmessage = ({ data }) => {
  busHandlers.get(data.name)?.forEach((handler) => handler(data.payload));
};
const bus: StageBus = {
  emit: (name, payload) => busChannel.postMessage({ name, payload }),
  listen: (name, handler) => {
    const handlers = busHandlers.get(name) ?? new Set();
    busHandlers.set(name, handlers);
    handlers.add(handler);
    return () => handlers.delete(handler);
  },
};
window.__KUMA_STAGE_BUS__ = bus;
// Closing the stage tab stands in for closing the TV window.
if (isStage) window.addEventListener("pagehide", () => bus.emit("stage-closed", null));
let stageTab: Window | null = null;

type Segment = { text: string; start: number };
type Line = { segments: Segment[]; end: number };

const TITLES = [
  ["ดาวดวงเดิม", "วงหมีขาว"],
  ["คืนฟ้าใส", "ฝนพรำ"],
  ["ทางกลับบ้าน", "ภูผา"],
  ["เพลงของเรา", "สายลม"],
  ["รักนะคนดี", "ฟ้าคราม"],
  ["ลมหนาวมาแล้ว", "ดอยหลวง"],
  ["ยิ้มไว้ก่อน", "ทะเลสาบ"],
  ["ใจเดียว", "ต้นข้าว"],
  ["ปีใหม่สดใส", "วงหมีขาว"],
  ["Midnight Train", "Blue Harbor"],
  ["ไม่เป็นไร", "ฝนพรำ"],
  ["บ้านริมน้ำ", "ภูผา"],
];

const LYRICS = [
  "แสงดาวพราวฟ้าในคืนนี้",
  "ลมหนาวพัดผ่านมาเบาเบา",
  "มีเธออยู่ตรงนี้ใกล้ใกล้",
  "ใจฉันก็อบอุ่นทุกที",
  "เดินไปด้วยกันบนทางยาวไกล",
  "ไม่ว่าวันไหนก็ไม่หวั่นใจ",
  "ร้องเพลงนี้ให้เธอฟัง",
  "ทุกถ้อยคำคือความจริงใจ",
];

const segmenter = new Intl.Segmenter("th", { granularity: "word" });

function buildLines(): { lines: Line[]; duration: number } {
  const lines: Line[] = [];
  let at = 6; // a sung line never starts before the intro is over
  const place = (text: string, seconds: number) => {
    const words = [...segmenter.segment(text)].map((part) => part.segment);
    const step = seconds / words.length;
    lines.push({
      segments: words.map((word, index) => ({ text: word, start: at + index * step })),
      end: at + seconds,
    });
    at += seconds + 0.6;
  };
  LYRICS.forEach((text) => place(text, 3.6));
  at += 12; // instrumental break
  LYRICS.slice(0, 4).forEach((text) => place(text, 3.6));
  return { lines, duration: at + 6 };
}

const KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const songs = Array.from({ length: 240 }, (_, index) => {
  const [title, artist] = TITLES[index % TITLES.length];
  const round = Math.floor(index / TITLES.length);
  return {
    folder: `${100 + (index % 9)}`,
    id: String(50000 + index).padStart(6, "0"),
    title: round === 0 ? title : `${title} ${round + 1}`,
    artist,
    lyr: `${index}.lyr`,
    cur: `${index}.cur`,
    playable: index % 37 !== 5,
  };
});

let generation = 0;
let duration = 0;
let baseKey = "G";
// Song time runs at `speed`: it is `anchorSong` seconds at wall time
// `anchorWall`, which moves whenever the speed changes or the song pauses.
// Date.now(), not performance.now(): the stage tab has its own time origin.
let playingNow = false;
let paused = false;
let speed = 1;
let anchorSong = 0;
let anchorWall = 0;

function seconds() {
  if (!playingNow) return 0;
  if (paused) return anchorSong;
  return anchorSong + ((Date.now() - anchorWall) / 1000) * speed;
}

function reanchor() {
  anchorSong = seconds();
  anchorWall = Date.now();
}

function clampSpeed(value: unknown) {
  const number = Number(value ?? 1);
  return Number.isFinite(number) ? Math.max(0.7, Math.min(1.3, number)) : 1;
}

const clockChannel = new BroadcastChannel("kuma-mock-clock");
function shareClock() {
  if (!isStage) {
    clockChannel.postMessage({ generation, playingNow, paused, speed, anchorSong, anchorWall, duration });
  }
}
if (isStage) {
  clockChannel.onmessage = ({ data }) => {
    ({ generation, playingNow, paused, speed, anchorSong, anchorWall, duration } = data);
  };
} else {
  // A stage tab that opens later asks by saying hello on the bus.
  bus.listen("stage-status", (status) => {
    if ((status as { type?: string }).type === "hello") shareClock();
  });
}

const channels = [
  { channel: 0, note_count: 820, program: 0, is_likely_melody: false },
  { channel: 1, note_count: 640, program: 33, is_likely_melody: false },
  { channel: 3, note_count: 512, program: 73, is_likely_melody: true },
  { channel: 4, note_count: 300, program: 48, is_likely_melody: false },
  { channel: 9, note_count: 1400, program: null, is_likely_melody: false },
];

function keyName(pitch: number) {
  return KEYS[(KEYS.indexOf(baseKey) + pitch + 120) % 12];
}

let prepared: Record<string, unknown> | null = null;

function load(payload: Record<string, unknown>) {
  const song = songs.find((entry) => entry.id === payload.id) ?? songs[0];
  const built = buildLines();
  generation += 1;
  playingNow = true;
  paused = false;
  speed = clampSpeed(payload.speed);
  anchorSong = 0;
  anchorWall = Date.now();
  duration = built.duration;
  setTimeout(shareClock);
  baseKey = KEYS[Number(song.id) % 12];
  const pitch = Number(payload.pitch ?? 0);
  return {
    title: song.title,
    artist: song.artist,
    key: keyName(pitch),
    duration,
    lines: built.lines,
    pitch,
    pitch_applied: true,
    bpm: 96 + (Number(song.id) % 7) * 8,
    speed,
    channels,
    generation,
    start_offset: 0,
    transition_point: duration - 4,
  };
}

mockWindows(isStage ? "stage" : "main", "main", "stage");
mockIPC(
  async (cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "defaults":
        return ["C:/mock/NCN", "C:/mock/font.sf2"];
      case "list_songs":
        await new Promise((resolve) => setTimeout(resolve, 200));
        return songs;
      case "search_lyrics":
        // Pretend the lyrics of every fifth song contain the query.
        return { ready: true, songs: songs.filter((_, index) => index % 5 === 0).slice(0, 8) };
      case "prepare_soundfont":
        await new Promise((resolve) => setTimeout(resolve, 300));
        return null;
      case "play_song": {
        await new Promise((resolve) => setTimeout(resolve, 250));
        prepared = null;
        return load(payload);
      }
      case "prepare_next":
        prepared = payload;
        return null;
      case "cancel_next":
        prepared = null;
        return null;
      case "position":
        if (!generation || !playingNow) return null;
        if (isStage) return { generation, seconds: seconds(), finished: seconds() > duration };
        if (prepared && seconds() > duration) {
          // Stands in for the engine starting the prepared song by itself.
          const now_playing = load(prepared);
          prepared = null;
          void emit("deck-switched", { generation, now_playing });
        }
        return { generation, seconds: seconds(), finished: seconds() > duration };
      case "set_live":
        if (payload.speed !== undefined && payload.speed !== null) {
          reanchor();
          speed = clampSpeed(payload.speed);
          shareClock();
        }
        return keyName(Number(payload.pitch ?? 0));
      case "set_paused":
        if (Boolean(payload.paused) !== paused) {
          reanchor();
          paused = Boolean(payload.paused);
        }
        shareClock();
        return null;
      case "stop_song":
        playingNow = false;
        paused = false;
        shareClock();
        return null;
      case "open_stage_window":
        // No second screen in a browser: report a plain window, as with one screen.
        if (!stageTab || stageTab.closed) stageTab = window.open("/?view=stage", "kuma-stage");
        else stageTab.focus();
        return false;
      case "close_stage_window":
        stageTab?.close();
        stageTab = null;
        return null;
      case "set_loudness":
        // Kept on window so the preview can check the switch reaches here.
        (window as unknown as { __kumaLoudness?: boolean }).__kumaLoudness =
          Boolean(payload.enabled);
        return null;
      case "plugin:window|set_fullscreen":
      case "fade_out":
      case "set_transition":
      case "set_eq":
      case "set_volume":
      case "set_synth_fx":
        return null;
      case "list_drum_kits":
        return [
          { program: 0, name: "Standard" },
          { program: 8, name: "Room" },
          { program: 16, name: "Power" },
          { program: 25, name: "TR-808" },
          { program: 32, name: "Jazz" },
        ];
      case "list_soundfonts":
        return ["C:/sf/LIVE.sf2", "C:/sf/BES-ROOM.sf2"];
      default:
        console.debug("[mock-tauri] unhandled", cmd, payload);
        return null;
    }
  },
  { shouldMockEvents: true },
);
