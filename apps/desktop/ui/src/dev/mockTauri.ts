// Development only: stands in for the Rust side when the UI runs in a plain
// browser (`npm run dev` without Tauri), so layout and flows can be checked.
// main.tsx loads this only under `import.meta.env.DEV` and only when the
// Tauri bridge is absent, so it never ships in a build. Song titles and lyric
// lines below are invented placeholders, not real songs.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";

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
let startedAt = 0;
let pausedAt: number | null = null;
let duration = 0;
let baseKey = "G";

function seconds() {
  const end = pausedAt ?? performance.now();
  return (end - startedAt) / 1000;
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
  startedAt = performance.now();
  pausedAt = null;
  duration = built.duration;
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
    channels,
    generation,
    start_offset: 0,
    transition_point: duration - 4,
  };
}

mockWindows("main");
mockIPC(
  async (cmd, args) => {
    const payload = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "defaults":
        return ["C:/mock/NCN", "C:/mock/font.sf2"];
      case "list_songs":
        await new Promise((resolve) => setTimeout(resolve, 200));
        return songs;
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
        if (!generation || !startedAt) return null;
        if (prepared && seconds() > duration) {
          // Stands in for the engine starting the prepared song by itself.
          const now_playing = load(prepared);
          prepared = null;
          void emit("deck-switched", { generation, now_playing });
        }
        return { generation, seconds: seconds(), finished: seconds() > duration };
      case "set_live":
        return keyName(Number(payload.pitch ?? 0));
      case "set_paused":
        if (payload.paused && pausedAt === null) pausedAt = performance.now();
        if (!payload.paused && pausedAt !== null) {
          startedAt += performance.now() - pausedAt;
          pausedAt = null;
        }
        return null;
      case "stop_song":
        startedAt = 0;
        pausedAt = null;
        return null;
      case "plugin:window|set_fullscreen":
      case "fade_out":
      case "set_transition":
      case "set_eq":
      case "set_volume":
        return null;
      default:
        console.debug("[mock-tauri] unhandled", cmd, payload);
        return null;
    }
  },
  { shouldMockEvents: true },
);
