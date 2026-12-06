import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { NowPlayingView, type NowPlaying } from "./components/NowPlayingView";
import { QueuePanel } from "./components/QueuePanel";
import { SongSearch } from "./components/SongSearch";
import { midiPitch, useQueue, type QueueItem, type SongEntry } from "./useQueue";
import { useHostSync, type PlaybackStatus } from "./sync/useHostSync";
import "./App.css";

type PlaybackInfo = NowPlaying & {
  generation: number;
  start_offset: number;
  transition_point: number;
};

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
  const [playing, setPlaying] = useState<PlaybackInfo | null>(null);
  const [currentMidi, setCurrentMidi] = useState<
    (QueueItem & { kind: "midi" }) | null
  >(null);
  const [now, setNow] = useState(0);
  const [message, setMessage] = useState("");
  const [video, setVideo] = useState<{ videoId: string; run: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // Guards against two starts at once (double click, or end of song).
  const starting = useRef(false);
  // Bumped on every start and stop, so a delayed skip never hits a newer song.
  const run = useRef(0);
  // The item currently loaded into the player, for the hub snapshot.
  const playingItem = useRef<QueueItem | null>(null);
  // The guest request currently being played, so status PATCHes stay ordered.
  const activeRequest = useRef<string | null>(null);
  const notifyPlaybackRef = useRef<
    (status: PlaybackStatus, requestId?: string | null) => void
  >(() => undefined);

  async function stop() {
    run.current += 1;
    await invoke("stop_song");
    playingItem.current = null;
    activeRequest.current = null;
    setPlaying(null);
    setCurrentMidi(null);
    setVideo(null);
  }

  async function play(item: QueueItem) {
    if (starting.current) return;
    starting.current = true;
    run.current += 1;
    const requestId = item.requestId ?? null;
    const sameRequest = requestId !== null && requestId === activeRequest.current;
    activeRequest.current = requestId;
    playingItem.current = item;
    setBusy(true);
    setMessage("");
    setPlaying(null);
    setCurrentMidi(null);
    setVideo(null);
    try {
      await invoke("stop_song");
      if (!sameRequest && requestId) {
        notifyPlaybackRef.current("Preparing", requestId);
      }
      if (item.kind === "youtube") {
        setVideo({ videoId: item.videoId, run: Date.now() });
        if (!sameRequest && requestId) {
          notifyPlaybackRef.current("Ready", requestId);
          notifyPlaybackRef.current("Playing", requestId);
        }
        return;
      }
      setMessage("กำลังโหลดเพลง...");
      const pitch = midiPitch(item.pitch);
      const info = await invoke<PlaybackInfo>("play_song", {
        root,
        folder: item.folder,
        id: item.id,
        lyr: item.lyr,
        cur: item.cur,
        soundfont,
        pitch,
      });
      setNow(0);
      setPlaying(info);
      setCurrentMidi({ ...item, pitch });
      playingItem.current = { ...item, pitch };
      setMessage("");
      if (!sameRequest && requestId) {
        notifyPlaybackRef.current("Ready", requestId);
        notifyPlaybackRef.current("Playing", requestId);
      }
    } catch (error) {
      if (requestId) notifyPlaybackRef.current("Failed", requestId);
      skipFailed(`เล่น ${item.title} ไม่ได้: ${error}`);
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }

  // window.confirm doesn't show a dialog in Tauri's webview, so a request
  // to change key while playing waits here for an in-app yes/no instead.
  const [pendingPitch, setPendingPitch] = useState<number | null>(null);

  function requestPlayingPitchChange(pitch: number) {
    if (!currentMidi || busy || starting.current) return;
    const nextPitch = midiPitch(pitch);
    if (nextPitch === midiPitch(currentMidi.pitch)) return;
    setPendingPitch(nextPitch);
  }

  async function confirmPlayingPitchChange() {
    if (pendingPitch === null || !currentMidi) return;
    const nextPitch = pendingPitch;
    setPendingPitch(null);
    await play({ ...currentMidi, pitch: nextPitch });
  }

  const {
    queue,
    queueRef,
    updateQueue,
    next,
    reserve,
    appendRequested,
  } = useQueue({
    playing: !!playing,
    video: !!video,
    starting,
    play,
    stop,
    setMessage,
  });

  const sync = useHostSync(songs, {
    getQueue: () => queueRef.current,
    getNowPlaying: () => playingItem.current,
    enqueue: appendRequested,
    updateQueue,
    advance,
  });
  notifyPlaybackRef.current = sync.notifyPlayback;

  // Natural completion or a manual skip both count as "Completed" for the
  // guest request the song carried.
  function advance() {
    const finished = playingItem.current;
    if (finished?.requestId) {
      notifyPlaybackRef.current("Completed", finished.requestId);
    }
    void next();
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
        const position = await invoke<{
          generation: number;
          seconds: number;
          finished: boolean;
        } | null>("position");
        if (done) return;
        if (position === null || position.generation !== playing.generation) return;
        const seconds = position.seconds;
        if (seconds < 0) {
          done = true;
          const failedId = playingItem.current?.requestId;
          if (failedId) notifyPlaybackRef.current("Failed", failedId);
          await stop();
          setMessage("อุปกรณ์เสียงมีปัญหา ตรวจลำโพงแล้วกดเล่นใหม่");
          return;
        }
        setNow(seconds);
        if (position.finished || seconds > playing.duration + 2) {
          done = true;
          const finishedId = playingItem.current?.requestId;
          if (finishedId) notifyPlaybackRef.current("Completed", finishedId);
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

  const [tab, setTab] = useState<"songs" | "settings">("songs");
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
          next={advance}
          stop={stop}
          skipFailed={skipFailed}
          playingPitch={currentMidi ? midiPitch(currentMidi.pitch) : null}
          onPlayingPitchChange={requestPlayingPitchChange}
        />
      </div>

      {pendingPitch !== null && (
        <div className="confirm-overlay">
          <div className="confirm-box">
            <p>เริ่มเพลงใหม่ในคีย์ใหม่?</p>
            <div className="confirm-actions">
              <button type="button" onClick={() => setPendingPitch(null)}>
                ยกเลิก
              </button>
              <button type="button" className="primary" onClick={() => void confirmPlayingPitchChange()}>
                ตกลง
              </button>
            </div>
          </div>
        </div>
      )}

      <aside>
        <QueuePanel queue={queue} updateQueue={updateQueue} />

        {sync.hasSession && !sync.online && (
          <p
            className="badge"
            style={{ color: "#ffb4a8", borderColor: "#7a2a20", padding: "6px 10px" }}
          >
            ออฟไลน์ – คิวในเครื่องเล่นต่อได้
          </p>
        )}

        <nav>
          {(
            [
              ["songs", `♪ เพลง (${songs.length})`],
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
          onPlay={(song) => play({ kind: "midi", pitch: 0, ...song })}
          onReserve={reserve}
        />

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

          <label>
            ที่อยู่เซิร์ฟเวอร์ (backendUrl)
            <input
              value={sync.config.backendUrl}
              onChange={(e) => sync.updateConfig({ backendUrl: e.target.value })}
            />
          </label>
          <label>
            ที่อยู่ฝั่งแขก (guestBaseUrl)
            <input
              value={sync.config.guestBaseUrl}
              onChange={(e) => sync.updateConfig({ guestBaseUrl: e.target.value })}
            />
          </label>
          <button type="button" onClick={() => void sync.createSession()}>
            สร้างรอบ
          </button>
          {sync.config.joinCode && (
            <p className="hint">
              รหัสเข้าร่วม: <b>{sync.config.joinCode}</b>
            </p>
          )}
          <button
            type="button"
            disabled={!sync.hasSession}
            onClick={() => void sync.uploadLibrary()}
          >
            อัปโหลดรายชื่อเพลง
          </button>
          {sync.status && <p className="hint">{sync.status}</p>}
        </section>
      </aside>
    </main>
  );
}

export default App;
