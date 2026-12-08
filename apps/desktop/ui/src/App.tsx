import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { NowPlayingView, type NowPlaying } from "./components/NowPlayingView";
import {
  MixerPanel,
  type EqGains,
  type MixerChannel,
  type MixerSource,
} from "./components/MixerPanel";
import { QueuePanel } from "./components/QueuePanel";
import { SongSearch } from "./components/SongSearch";
import { midiPitch, useQueue, type QueueItem, type SongEntry } from "./useQueue";
import { useHostSync, type PlaybackStatus } from "./sync/useHostSync";
import {
  onEmbedStatus,
  rampYouTubeVolume,
  sendEmbedCommand,
  type YouTubeController,
} from "./youtube";
import "./App.css";

type PlaybackInfo = NowPlaying & {
  channels: ChannelInfo[];
  generation: number;
  start_offset: number;
  transition_point: number;
};

type ChannelInfo = {
  channel: number;
  note_count: number;
  program: number | null;
  is_likely_melody: boolean;
};

type TransitionMode = "Off" | "Gapless" | "SmartNonstop";
type PlayOptions = {
  youtubeHandoff?: boolean;
  keepYouTubeUntilReady?: boolean;
  youtubeFade?: Promise<void>;
  skipStop?: boolean;
};
type DeckSwitched = { generation: number; now_playing: PlaybackInfo };

const YOUTUBE_AUDIO_AVAILABLE = true;
const EMPTY_EQ: EqGains = { low: 0, lowMid: 0, mid: 0, highMid: 0, high: 0 };

function readEq(name: string): EqGains {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "null") as Partial<EqGains> | null;
    const gain = (candidate: number | undefined) =>
      typeof candidate === "number" && Number.isFinite(candidate)
        ? Math.max(-8, Math.min(8, candidate))
        : 0;
    return {
      low: gain(value?.low),
      lowMid: gain(value?.lowMid),
      mid: gain(value?.mid),
      highMid: gain(value?.highMid),
      high: gain(value?.high),
    };
  } catch {
    return EMPTY_EQ;
  }
}

function eqBands(gains: EqGains): [number, number, number, number, number] {
  return [gains.low, gains.lowMid, gains.mid, gains.highMid, gains.high];
}

function sameChannels(a: number[], b: number[]) {
  return a.length === b.length && a.every((channel, index) => channel === b[index]);
}

function useStored(name: string) {
  const [value, setValue] = useState(() => localStorage.getItem(name) ?? "");
  useEffect(() => localStorage.setItem(name, value), [name, value]);
  return [value, setValue] as const;
}

function App() {
  const [root, setRoot] = useStored("ncnRoot");
  const [soundfont, setSoundfont] = useStored("soundfont");
  const [ytKey] = useStored("youtubeKey");
  const [midiEq, setMidiEq] = useState<EqGains>(() => readEq("mixer.eq.midi"));
  const [youtubeEq, setYoutubeEq] = useState<EqGains>(() => readEq("mixer.eq.youtube"));
  const [vocalCut, setVocalCut] = useState(0);
  const [muteGuide, setMuteGuide] = useState(
    () => localStorage.getItem("mixer.muteGuide") === "true",
  );
  const [mutedChannels, setMutedChannels] = useState<number[]>([]);
  const [startedMutedChannels, setStartedMutedChannels] = useState<number[]>([]);
  const [songs, setSongs] = useState<SongEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [playing, setPlaying] = useState<PlaybackInfo | null>(null);
  const [currentMidi, setCurrentMidi] = useState<
    (QueueItem & { kind: "midi" }) | null
  >(null);
  const [now, setNow] = useState(0);
  const [message, setMessage] = useState("");
  const [video, setVideo] = useState<{
    videoId: string;
    run: number;
    rampOnReady: boolean;
  } | null>(null);
  const [videoPitch, setVideoPitch] = useState(0);
  const [transitionMode, setTransitionMode] = useState<TransitionMode>("SmartNonstop");
  const [crossfadeSeconds, setCrossfadeSeconds] = useState(4);
  const [preparedNext, setPreparedNext] = useState<QueueItem | null>(null);
  const [busy, setBusy] = useState(false);
  const eqFrame = useRef<number | null>(null);
  const queuedEq = useRef<{ source: MixerSource; gains: EqGains } | null>(null);
  const vocalFrame = useRef<number | null>(null);
  const queuedVocalCut = useRef(0);
  const confirmedEq = useRef({ midi: midiEq, youtube: youtubeEq });
  const confirmedVocalCut = useRef(0);
  // Guards against two starts at once (double click, or end of song).
  const starting = useRef(false);
  // Bumped on every start and stop, so a delayed skip never hits a newer song.
  const run = useRef(0);
  // The item currently loaded into the player, for the hub snapshot.
  const playingItem = useRef<QueueItem | null>(null);
  // The guest request currently being played, so status PATCHes stay ordered.
  const activeRequest = useRef<string | null>(null);
  const youtubePlayerRef = useRef<YouTubeController | null>(null);
  const preparedNextRef = useRef<{
    item: QueueItem;
    sourceGeneration: number;
  } | null>(null);
  const transitioning = useRef(false);
  const notifyPlaybackRef = useRef<
    (status: PlaybackStatus, requestId?: string | null) => void
  >(() => undefined);

  function mutedFor(channels: ChannelInfo[] | null, manual = mutedChannels) {
    const muted = new Set(manual);
    if (muteGuide) {
      channels?.forEach((channel) => {
        if (channel.is_likely_melody) muted.add(channel.channel);
      });
    }
    return [...muted].sort((a, b) => a - b);
  }

  async function sendEqNow(source: MixerSource, gains: EqGains) {
    if (source === "midi") {
      await invoke("set_eq", { bands: eqBands(gains) });
    } else {
      sendEmbedCommand(youtubePlayerRef.current, "eq", gains);
    }
    confirmedEq.current[source] = gains;
  }

  function onEqChange(source: MixerSource, gains: EqGains) {
    if (source === "midi") {
      setMidiEq(gains);
      localStorage.setItem("mixer.eq.midi", JSON.stringify(gains));
    } else {
      setYoutubeEq(gains);
      localStorage.setItem("mixer.eq.youtube", JSON.stringify(gains));
    }
    queuedEq.current = { source, gains };
    if (eqFrame.current !== null) return;
    eqFrame.current = window.requestAnimationFrame(() => {
      eqFrame.current = null;
      const pending = queuedEq.current;
      queuedEq.current = null;
      if (!pending) return;
      void sendEqNow(pending.source, pending.gains).catch((error) => {
        const confirmed = confirmedEq.current[pending.source];
        if (pending.source === "midi") {
          setMidiEq(confirmed);
          localStorage.setItem("mixer.eq.midi", JSON.stringify(confirmed));
        } else {
          setYoutubeEq(confirmed);
          localStorage.setItem("mixer.eq.youtube", JSON.stringify(confirmed));
        }
        setMessage(`ปรับเสียงไม่ได้: ${error}`);
      });
    });
  }

  function onVocalCutChange(value: number) {
    setVocalCut(value);
    queuedVocalCut.current = value;
    if (vocalFrame.current !== null) return;
    vocalFrame.current = window.requestAnimationFrame(() => {
      vocalFrame.current = null;
      const pending = queuedVocalCut.current;
      void sendEmbedCommand(youtubePlayerRef.current, "vocals", { amount: pending / 100 });
      confirmedVocalCut.current = pending;
    });
  }

  function isSameMidi(item: QueueItem) {
    return item.kind === "midi" &&
      currentMidi?.kind === "midi" &&
      item.folder === currentMidi.folder &&
      item.id === currentMidi.id;
  }

  async function stop() {
    run.current += 1;
    transitioning.current = false;
    preparedNextRef.current = null;
    setPreparedNext(null);
    youtubePlayerRef.current = null;
    await invoke("stop_song");
    playingItem.current = null;
    activeRequest.current = null;
    setPlaying(null);
    setCurrentMidi(null);
    setVideo(null);
    setMutedChannels([]);
    setStartedMutedChannels([]);
  }

  async function play(item: QueueItem, options: PlayOptions = {}) {
    if (starting.current) return;
    starting.current = true;
    run.current += 1;
    const playRun = run.current;
    transitioning.current = false;
    preparedNextRef.current = null;
    setPreparedNext(null);
    const requestId = item.requestId ?? null;
    const sameRequest = requestId !== null && requestId === activeRequest.current;
    const sameMidi = isSameMidi(item);
    const nextManualMutes = sameMidi ? mutedChannels : [];
    const requestedMutes = item.kind === "midi"
      ? mutedFor(sameMidi ? playing?.channels ?? null : null, nextManualMutes)
      : [];
    activeRequest.current = requestId;
    playingItem.current = item;
    setBusy(true);
    setMessage("");
    setPlaying(null);
    setCurrentMidi(null);
    if (!options.keepYouTubeUntilReady) {
      youtubePlayerRef.current = null;
      setVideo(null);
    }
    try {
      if (!options.skipStop) await invoke("stop_song");
      if (!sameRequest && requestId) {
        notifyPlaybackRef.current("Preparing", requestId);
      }
      if (item.kind === "youtube") {
        setMutedChannels([]);
        setStartedMutedChannels([]);
        setVideoPitch(midiPitch(item.pitch));
        setVideo({
          videoId: item.videoId,
          run: Date.now(),
          rampOnReady: !!options.youtubeHandoff,
        });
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
        mutedChannels: requestedMutes,
      });
      if (options.youtubeFade) await options.youtubeFade.catch(() => undefined);
      setNow(info.start_offset);
      setPlaying(info);
      setCurrentMidi({ ...item, pitch });
      setMutedChannels(nextManualMutes);
      setStartedMutedChannels(requestedMutes);
      playingItem.current = { ...item, pitch };
      if (options.keepYouTubeUntilReady) {
        youtubePlayerRef.current = null;
        setVideo(null);
      }
      setMessage("");
      void prepareNext(item, info.generation, playRun);
      if (!sameRequest && requestId) {
        notifyPlaybackRef.current("Ready", requestId);
        notifyPlaybackRef.current("Playing", requestId);
      }
    } catch (error) {
      if (requestId) notifyPlaybackRef.current("Failed", requestId);
      if (options.keepYouTubeUntilReady) {
        youtubePlayerRef.current = null;
        setVideo(null);
      }
      skipFailed(`เล่น ${item.title} ไม่ได้: ${error}`);
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }

  async function prepareNext(
    current: QueueItem,
    sourceGeneration: number,
    playRun: number,
  ) {
    const item = queueRef.current[0];
    if (current.kind !== "midi" || item?.kind !== "midi") return;
    const shouldAutoTransition = transitionMode !== "Off";
    const prepared = shouldAutoTransition ? { item, sourceGeneration } : null;
    if (prepared) preparedNextRef.current = prepared;
    try {
      await invoke("prepare_next", {
        root,
        folder: item.folder,
        id: item.id,
        soundfont,
        pitch: midiPitch(item.pitch),
        mutedChannels: mutedFor(null, []),
      });
      if (
        !prepared ||
        run.current !== playRun ||
        queueRef.current[0] !== item ||
        playingItem.current?.kind !== "midi"
      ) {
        return;
      }
      setPreparedNext(item);
    } catch (error) {
      if (prepared && preparedNextRef.current === prepared) {
        preparedNextRef.current = null;
        setPreparedNext(null);
      }
      if (run.current === playRun) setMessage(`เตรียมเพลงถัดไปไม่ได้: ${error}`);
    }
  }

  // window.confirm doesn't show a dialog in Tauri's webview, so a request
  // to change key while playing waits here for an in-app yes/no instead.
  const [pendingPitch, setPendingPitch] = useState<number | null>(null);
  const [pendingMuteRestart, setPendingMuteRestart] = useState(false);

  function requestPlayingPitchChange(pitch: number) {
    // YouTube shifts live in the embed, so there is nothing to restart.
    if (video) {
      setVideoPitch(midiPitch(pitch));
      sendEmbedCommand(youtubePlayerRef.current, "key", { semitones: midiPitch(pitch) });
      return;
    }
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

  async function confirmMuteRestart() {
    if (!currentMidi) return;
    setPendingMuteRestart(false);
    await play({ ...currentMidi });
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
  const nextRef = useRef(next);
  nextRef.current = next;

  useEffect(() => {
    if (transitionMode === "Off") {
      preparedNextRef.current = null;
      setPreparedNext(null);
    }
    void invoke("set_transition", {
      mode: transitionMode,
      crossfadeS: crossfadeSeconds,
    }).catch((error) => setMessage(`ตั้งค่าการเปลี่ยนเพลงไม่ได้: ${error}`));
  }, [transitionMode, crossfadeSeconds]);

  useEffect(() => {
    void invoke("set_eq", { bands: eqBands(midiEq) }).catch((error) =>
      setMessage(`ตั้งค่า EQ ไม่ได้: ${error}`),
    );
  }, []);

  useEffect(() => {
    localStorage.setItem("mixer.muteGuide", String(muteGuide));
  }, [muteGuide]);

  useEffect(() => {
    const remove = onEmbedStatus((status) => {
      if (status.type === "error") {
        setMessage(`ปรับเสียงไม่ได้: ${status.message ?? "เกิดข้อผิดพลาด"}`);
        setYoutubeEq(confirmedEq.current.youtube);
        localStorage.setItem("mixer.eq.youtube", JSON.stringify(confirmedEq.current.youtube));
        setVocalCut(confirmedVocalCut.current);
      }
      if (status.pitchError) {
        setVideoPitch(0);
        setMessage(`ปรับคีย์ YouTube ไม่ได้ เล่นคีย์เดิม: ${status.pitchError}`);
      }
      if (status.type === "status" || status.type === "ready") {
        if (status.eq) confirmedEq.current.youtube = status.eq;
        if (typeof status.vocalCut === "number") confirmedVocalCut.current = status.vocalCut * 100;
      }
    });
    return remove;
  }, []);

  useEffect(() => {
    const prepared = preparedNextRef.current;
    if (prepared && queueRef.current[0] !== prepared.item) {
      preparedNextRef.current = null;
      setPreparedNext(null);
    }
  }, [queue]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<DeckSwitched>("deck-switched", (event) => {
      const prepared = preparedNextRef.current;
      const item = queueRef.current[0];
      const info = event.payload.now_playing;
      if (
        disposed ||
        !prepared ||
        !item ||
        item !== prepared.item ||
        item.kind !== "midi" ||
        event.payload.generation === prepared.sourceGeneration ||
        !info
      ) {
        return;
      }
      preparedNextRef.current = null;
      setPreparedNext(null);
      updateQueue((items) => (items[0] === item ? items.slice(1) : items));
      playingItem.current = item;
      activeRequest.current = item.requestId ?? null;
      setPlaying(info);
      setCurrentMidi({ ...item, pitch: midiPitch(item.pitch) });
      setStartedMutedChannels([]);
      setNow(info.start_offset);
      transitioning.current = false;
      if (item.requestId) {
        notifyPlaybackRef.current("Ready", item.requestId);
        notifyPlaybackRef.current("Playing", item.requestId);
      }
    }).then((remove) => {
      if (disposed) remove();
      else unlisten = remove;
    }).catch((error) => {
      if (!disposed) setMessage(`รับการเปลี่ยนเด็คไม่ได้: ${error}`);
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!video) return;
    let disposed = false;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (disposed || inFlight || transitioning.current) return;
      const player = youtubePlayerRef.current;
      const item = queueRef.current[0];
      if (!player || item?.kind !== "midi" || player.getPlayerState() !== 1) return;
      const current = player.getCurrentTime();
      const duration = player.getDuration();
      const remaining = duration - current;
      if (
        !Number.isFinite(remaining) ||
        duration <= 0 ||
        current < 0 ||
        remaining > crossfadeSeconds
      ) return;
      inFlight = true;
      transitioning.current = true;
      const fade = rampYouTubeVolume(
        player,
        100,
        0,
        Math.min(300, crossfadeSeconds * 1000),
      ).catch(() => undefined);
      await nextRef.current({
        keepYouTubeUntilReady: true,
        youtubeFade: fade,
        skipStop: true,
      });
    }, 500);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [video, crossfadeSeconds]);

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
        const lyricSeconds = seconds + playing.start_offset;
        setNow(lyricSeconds);
        const nextItem = queueRef.current[0];
        if (
          !transitioning.current &&
          nextItem?.kind === "youtube" &&
          lyricSeconds >= playing.transition_point
        ) {
          transitioning.current = true;
          done = true;
          try {
            await invoke("fade_out", { seconds: crossfadeSeconds });
            await nextRef.current({
              youtubeHandoff: true,
              skipStop: true,
            });
          } catch (error) {
            transitioning.current = false;
            skipFailed(`เปลี่ยนไป YouTube ไม่ได้: ${error}`);
          }
          return;
        }
        if (position.finished || seconds > playing.duration + 2) {
          done = true;
          if (preparedNextRef.current) return;
          const finishedId = playingItem.current?.requestId;
          if (finishedId) notifyPlaybackRef.current("Completed", finishedId);
          await nextRef.current();
        }
      } finally {
        waiting = false;
      }
    }, 40);
    return () => {
      done = true;
      clearInterval(timer);
    };
  }, [playing, crossfadeSeconds]);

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

  const [tab, setTab] = useState<"songs" | "mixer" | "settings">("songs");
  const [full, setFull] = useState(false);

  const upNext = queue[0];
  const playingSource: MixerSource | null = video ? "youtube" : playing ? "midi" : null;
  const currentChannels: MixerChannel[] | null = playingSource === "midi"
    ? playing?.channels ?? null
    : null;
  const desiredMutedChannels = mutedFor(currentChannels);
  const mutePending = !!playing && !sameChannels(desiredMutedChannels, startedMutedChannels);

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
          playingPitch={video ? videoPitch : currentMidi ? midiPitch(currentMidi.pitch) : null}
          onPlayingPitchChange={requestPlayingPitchChange}
          transitionStatus={
            (playing || video) && upNext
              ? preparedNext?.kind === "midi"
                ? "ต่อเนื่อง (Gapless)"
                : "เฟดเปลี่ยนเพลง – YouTube ไม่รับประกันความต่อเนื่อง"
              : null
          }
          onYouTubeReady={(player) => {
            youtubePlayerRef.current = player;
            sendEmbedCommand(player, "key", { semitones: videoPitch });
            sendEmbedCommand(player, "eq", youtubeEq);
            sendEmbedCommand(player, "vocals", { amount: vocalCut / 100 });
          }}
          mixerActive={
            Object.values(midiEq).some((value) => value !== 0) ||
            Object.values(youtubeEq).some((value) => value !== 0) ||
            vocalCut > 0 ||
            muteGuide ||
            mutedChannels.length > 0
          }
          onOpenMixer={() => setTab("mixer")}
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

      {pendingMuteRestart && (
        <div className="confirm-overlay">
          <div className="confirm-box">
            <p>เริ่มเพลงนี้ใหม่เพื่อใช้การปิดเสียง? เพลงจะเริ่มจากต้น</p>
            <div className="confirm-actions">
              <button type="button" onClick={() => setPendingMuteRestart(false)}>
                ยกเลิก
              </button>
              <button type="button" className="primary" onClick={() => void confirmMuteRestart()}>
                เริ่มใหม่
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
            style={{ color: "var(--warn)", borderColor: "var(--warn-line)", padding: "6px 10px" }}
          >
            ออฟไลน์ – คิวในเครื่องเล่นต่อได้
          </p>
        )}

        <nav>
          {(
            [
              ["songs", "♪ เพลง"],
              ["mixer", "🎚 เสียง"],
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
          tab={tab === "songs" ? "songs" : "settings"}
          songs={songs}
          filter={filter}
          setFilter={setFilter}
          ytKey={ytKey}
          busy={busy}
          isPlaying={!!playing || !!video}
          onPlay={(song) => play({ kind: "midi", pitch: 0, ...song })}
          onReserve={reserve}
          onOpenSettings={() => setTab("settings")}
        />

        <MixerPanel
          hidden={tab !== "mixer"}
          youtubeAudioAvailable={YOUTUBE_AUDIO_AVAILABLE}
          playingSource={playingSource}
          midiEq={midiEq}
          youtubeEq={youtubeEq}
          onEqChange={onEqChange}
          vocalCut={vocalCut}
          onVocalCutChange={onVocalCutChange}
          channels={currentChannels}
          mutedChannels={mutedChannels}
          muteGuide={muteGuide}
          onMuteChange={setMutedChannels}
          onMuteGuideChange={setMuteGuide}
          mutePending={mutePending}
          muteAppliesLive={false}
          onRestartForMute={() => setPendingMuteRestart(true)}
        />

        <section className="panel" hidden={tab !== "settings"}>
          <label>
            โหมดเปลี่ยนเพลง
            <select
              value={transitionMode}
              onChange={(event) => setTransitionMode(event.target.value as TransitionMode)}
            >
              <option value="Off">ปิด</option>
              <option value="Gapless">ต่อเนื่อง (Gapless)</option>
              <option value="SmartNonstop">SmartNonstop</option>
            </select>
          </label>
          <label>
            ระยะเฟด (วินาที): {crossfadeSeconds.toFixed(1)}
            <input
              type="range"
              min="0"
              max="10"
              step="0.5"
              value={crossfadeSeconds}
              onChange={(event) => setCrossfadeSeconds(Number(event.target.value))}
            />
          </label>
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
