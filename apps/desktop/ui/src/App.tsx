import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { NowPlayingView, type NowPlaying } from "./components/NowPlayingView";
import { QueuePanel } from "./components/QueuePanel";
import { SongSearch } from "./components/SongSearch";
import { useQueue, type QueueItem, type SongEntry } from "./useQueue";
import { YouTubeSearch } from "./youtubeSearch";
import "./App.css";

function useStored(name: string) {
  const [value, setValue] = useState(() => localStorage.getItem(name) ?? "");
  useEffect(() => localStorage.setItem(name, value), [name, value]);
  return [value, setValue] as const;
}

function App() {
  const [root, setRoot] = useStored("ncnRoot");
  const [soundfont, setSoundfont] = useStored("soundfont");
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const [now, setNow] = useState(0);
  const [message, setMessage] = useState("");
  const [video, setVideo] = useState<{ videoId: string; run: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // Guards against two starts at once (double click, or end of song).
  const starting = useRef(false);
  // Bumped on every start and stop, so a delayed skip never hits a newer song.
  const run = useRef(0);

  async function stop() {
    run.current += 1;
    await invoke("stop_song");
    setPlaying(null);
    setVideo(null);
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

  const {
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
  } = useQueue({
    playing: !!playing,
    video: !!video,
    starting,
    play,
    stop,
    setMessage,
  });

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

  const [tab, setTab] = useState<"songs" | "youtube" | "settings">("songs");
  const [full, setFull] = useState(false);

  const upNext = queue[0];

  return (
    <main className={full ? "app full" : "app"}>
      <div className="left">
        <NowPlayingView
          video={video}
          playing={playing}
          now={now}
          upNext={upNext}
          busy={busy}
          queueLength={queue.length}
          message={message}
          full={full}
          setFull={setFull}
          next={next}
          stop={stop}
          skipFailed={skipFailed}
        />
      </div>

      <aside>
        <QueuePanel queue={queue} updateQueue={updateQueue} />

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

        <SongSearch
          tab={tab}
          songs={songs}
          filter={filter}
          setFilter={setFilter}
          busy={busy}
          onPlay={(song) => play({ kind: "midi", ...song })}
          onReserve={(song) => reserve({ kind: "midi", ...song })}
        />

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
