import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { YouTubeScreen, youtubeId } from "./youtube";
import { YouTubeSearch } from "./youtubeSearch";
import "./App.css";

type SongEntry = { folder: string; id: string; title: string; artist: string };
type QueueItem =
  | ({ kind: "midi" } & SongEntry)
  | { kind: "youtube"; videoId: string; title: string };
type Line = { segments: { text: string; start: number }[]; end: number };
type NowPlaying = {
  title: string;
  artist: string;
  key: string;
  duration: number;
  lines: Line[];
};

function useStored(name: string) {
  const [value, setValue] = useState(() => localStorage.getItem(name) ?? "");
  useEffect(() => localStorage.setItem(name, value), [name, value]);
  return [value, setValue] as const;
}

const label = (item: QueueItem) =>
  item.kind === "midi"
    ? `${item.title} - ${item.artist}`
    : `YouTube: ${item.title}`;

// The queue survives a restart of the app.
function storedQueue(): QueueItem[] {
  try {
    const value = JSON.parse(localStorage.getItem("queue") ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function LyricLine({ line, now }: { line?: Line; now: number }) {
  return (
    <p className="lyric">
      {line?.segments.map((segment, index) => (
        <span key={index} className={segment.start <= now ? "sung" : ""}>
          {segment.text}
        </span>
      ))}
      {" "}
    </p>
  );
}

function App() {
  const [root, setRoot] = useStored("ncnRoot");
  const [soundfont, setSoundfont] = useStored("soundfont");
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const [now, setNow] = useState(0);
  const [message, setMessage] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>(storedQueue);
  const [video, setVideo] = useState<{ videoId: string; run: number } | null>(null);
  const [link, setLink] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  useEffect(() => localStorage.setItem("queue", JSON.stringify(queue)), [queue]);
  const [busy, setBusy] = useState(false);
  // Guards against two starts at once (double click, or end of song).
  const starting = useRef(false);
  const queueRef = useRef(queue);
  // Bumped on every start and stop, so a delayed skip never hits a newer song.
  const run = useRef(0);
  // The ref changes immediately; a song ending right now sees the new queue.
  function updateQueue(change: (items: QueueItem[]) => QueueItem[]) {
    queueRef.current = change(queueRef.current);
    setQueue(queueRef.current);
  }

  function skipFailed(message: string) {
    setMessage(message);
    const failed = run.current;
    setTimeout(() => {
      if (run.current === failed && queueRef.current.length > 0) next();
    }, 5000);
  }

  useEffect(() => {
    invoke<[string | null, string | null]>("defaults").then(([ncn, sf2]) => {
      if (ncn) setRoot(ncn);
      if (sf2) setSoundfont(sf2);
      const folder = ncn ?? localStorage.getItem("ncnRoot");
      const font = sf2 ?? localStorage.getItem("soundfont");
      if (folder && font) load(folder, font);
    });
  }, []);

  useEffect(() => {
    if (!playing) return;
    // One request at a time, and replies for an old song are ignored.
    let done = false;
    let waiting = false;
    const timer = setInterval(async () => {
      if (waiting || done) return;
      waiting = true;
      try {
        const seconds = await invoke<number | null>("position");
        if (done) return;
        if (seconds === null) return;
        if (seconds < 0) {
          done = true;
          await stop();
          setMessage("อุปกรณ์เสียงมีปัญหา ตรวจลำโพงแล้วกดเล่นใหม่");
          return;
        }
        setNow(seconds);
        if (seconds > playing.duration + 2) {
          done = true;
          await next();
        }
      } finally {
        waiting = false;
      }
    }, 40);
    return () => {
      done = true;
      clearInterval(timer);
    };
  }, [playing]);

  async function load(folder = root, font = soundfont) {
    try {
      const found = await invoke<SongEntry[]>("list_songs", { root: folder });
      setSongs(found);
      setMessage("กำลังเตรียม SoundFont...");
      await invoke("prepare_soundfont", { soundfont: font });
      setMessage(`พร้อมแล้ว พบ ${found.length} เพลง`);
    } catch (error) {
      setMessage(String(error));
    }
  }

  async function play(item: QueueItem) {
    if (starting.current) return;
    starting.current = true;
    run.current += 1;
    setBusy(true);
    setMessage("");
    setPlaying(null);
    setVideo(null);
    try {
      await invoke("stop_song");
      if (item.kind === "youtube") {
        setVideo({ videoId: item.videoId, run: Date.now() });
        return;
      }
      setMessage("กำลังโหลดเพลง...");
      const info = await invoke<NowPlaying>("play_song", {
        root,
        folder: item.folder,
        id: item.id,
        soundfont,
      });
      setNow(0);
      setPlaying(info);
      setMessage("");
    } catch (error) {
      skipFailed(`เล่น ${item.title} ไม่ได้: ${error}`);
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }

  async function stop() {
    run.current += 1;
    await invoke("stop_song");
    setPlaying(null);
    setVideo(null);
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

  // Two lyric rows that alternate, as on a karaoke screen.
  const lines = playing?.lines.filter((line) => line.segments.length > 0) ?? [];
  let current = 0;
  while (current + 1 < lines.length && now >= lines[current].end) current += 1;
  const top = current % 2 === 0 ? lines[current] : lines[current + 1];
  const bottom = current % 2 === 0 ? lines[current + 1] : lines[current];

  const [tab, setTab] = useState<"songs" | "youtube" | "settings">("songs");
  const [full, setFull] = useState(false);

  async function toggleFull(value: boolean) {
    setFull(value);
    try {
      await getCurrentWindow().setFullscreen(value);
    } catch {
      // Outside the desktop app only the layout changes.
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") toggleFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clock = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const progress = playing
    ? Math.min(100, (now / Math.max(playing.duration, 1)) * 100)
    : 0;
  const upNext = queue[0];

  const needle = filter.trim().toLowerCase();
  const shown = songs.filter((song) =>
    `${song.id} ${song.title} ${song.artist}`.toLowerCase().includes(needle),
  );

  return (
    <main className={full ? "app full" : "app"}>
      <div className="left">
        <section className="stage">
          {video ? (
            <YouTubeScreen
              key={video.run}
              videoId={video.videoId}
              onEnded={next}
              onError={skipFailed}
            />
          ) : playing ? (
            <>
              <header>
                <h1>{playing.title}</h1>
                <p>
                  {playing.artist} · คีย์ {playing.key}
                </p>
              </header>
              <div className="lyrics">
                <LyricLine line={top} now={now} />
                <LyricLine line={bottom} now={now} />
              </div>
            </>
          ) : (
            <div className="idle">
              <div className="logo">
                KUMA <span>KARAOKE</span>
              </div>
              <p>เลือกเพลงจากด้านขวาได้เลย</p>
            </div>
          )}
          {upNext && <p className="upnext">เพลงต่อไป: {label(upNext)}</p>}
        </section>

        <div className="progress">
          <div style={{ width: `${progress}%` }} />
        </div>

        <footer className="transport">
          <button type="button" onClick={stop} disabled={!playing && !video}>
            ■ หยุด
          </button>
          <button
            type="button"
            className="primary"
            onClick={next}
            disabled={busy || queue.length === 0}
          >
            ⏭ เพลงถัดไป
          </button>
          <span className="time">
            {playing ? `${clock(now)} / ${clock(playing.duration)}` : ""}
          </span>
          <p role="status">{message}</p>
          <button type="button" onClick={() => toggleFull(!full)}>
            {full ? "ออกจากเต็มจอ (Esc)" : "⛶ เต็มจอ"}
          </button>
        </footer>
      </div>

      <aside>
        <section className="queue">
          <h2>
            คิวเพลง <b>{queue.length}</b>
          </h2>
          {queue.length === 0 && <p className="hint">ยังไม่มีเพลงในคิว</p>}
          <ol>
            {queue.map((item, index) => (
              <li key={index}>
                <b>{index + 1}</b>
                <span>{label(item)}</span>
                <button
                  type="button"
                  aria-label={`ลบ ${label(item)}`}
                  onClick={() =>
                    updateQueue((items) => items.filter((_, i) => i !== index))
                  }
                >
                  ✕
                </button>
              </li>
            ))}
          </ol>
        </section>

        <nav>
          {(
            [
              ["songs", `♪ เพลง (${songs.length})`],
              ["youtube", "▶ YouTube"],
              ["settings", "⚙ ตั้งค่า"],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? "active" : ""}
              onClick={() => setTab(id)}
            >
              {text}
            </button>
          ))}
        </nav>

        <section className="panel" hidden={tab !== "songs"}>
          <input
            className="search"
            placeholder="ค้นหาชื่อเพลง นักร้อง หรือรหัส"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <ul className="songs">
            {shown.map((song) => (
              <li key={`${song.folder}/${song.id}`}>
                <span>
                  <strong>{song.title}</strong>
                  <small>
                    {song.artist} · {song.id}
                  </small>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`เล่น ${song.title}`}
                  onClick={() => play({ kind: "midi", ...song })}
                >
                  ▶
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => reserve({ kind: "midi", ...song })}
                >
                  จอง
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel" hidden={tab !== "youtube"}>
          <YouTubeSearch
            onPick={(videoId, title) =>
              reserve({ kind: "youtube", videoId, title })
            }
          />
          <h3>หรือวางลิงก์</h3>
          <input
            placeholder="วางลิงก์ YouTube"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <input
            placeholder="ชื่อเพลง (ไม่ใส่ก็ได้)"
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
          />
          <button type="button" onClick={reserveLink}>
            + จองคลิปนี้
          </button>
        </section>

        <section className="panel" hidden={tab !== "settings"}>
          <label>
            โฟลเดอร์ NCN
            <input value={root} onChange={(e) => setRoot(e.target.value)} />
          </label>
          <label>
            ไฟล์ SoundFont (.sf2)
            <input
              value={soundfont}
              onChange={(e) => setSoundfont(e.target.value)}
            />
          </label>
          <button type="button" onClick={() => load()}>
            โหลดรายชื่อเพลง
          </button>
        </section>
      </aside>
    </main>
  );
}

export default App;
