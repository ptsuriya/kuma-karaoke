import { readThemeSettings, saveThemeSettings, useTheme } from "./theme";
import { settingLabel, type HostSetting, type HostSettingsSnapshot } from "./sync/settings";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Stage, type NowPlaying, type StageVideo } from "./components/Stage";
import { Transport } from "./components/Transport";
import { SettingsPanel, type TransitionMode } from "./components/SettingsPanel";
import { TvOverlay } from "./components/TvOverlay";
import { QuickSearch } from "./components/QuickSearch";
import { Icon } from "./components/Icon";
import { guestJoinUrl } from "./sync/config";
import {
  DEFAULT_SYNTH_FX,
  MixerPanel,
  type DrumKit,
  type MixerChannel,
  type MixerSource,
  type SynthFx,
} from "./components/MixerPanel";
import { EQ_PRESETS, FLAT_EQ, isFlat, readEqGains, type EqGains } from "./eq";
import { QueuePanel } from "./components/QueuePanel";
import { SongSearch } from "./components/SongSearch";
import {
  midiPitch,
  sameQueueSong,
  songTempo,
  TEMPO_MAX,
  TEMPO_MIN,
  TEMPO_STEP,
  tempoLabel,
  useQueue,
  type QueueItem,
  type SongEntry,
} from "./useQueue";
import { useHostSync, type PlaybackStatus } from "./sync/useHostSync";
import {
  onEmbedStatus,
  rampYouTubeVolume,
  effectiveLevel,
  sendEmbedCommand,
  setEmbedSink,
  keyExtensionFound,
  setYouTubeAudioAvailable,
  setYouTubeLevel,
  setYouTubeLoudness,
  YOUTUBE_AUDIO_AVAILABLE,
  nearestRate,
  steppedRate,
  youtubeRates,
  type YouTubeController,
  type YouTubeEmbedStatus,
} from "./youtube";
import { connectAi, setAiAmount, setAiInChrome, startAi, watchAi, type AiState } from "./aiVocal";
import { emitStage, listenStage, type StageState, type StageStatus } from "./stage/bus";
import { RemoteYouTube } from "./stage/remote";
import { CHROME_STAGE_USEFUL, chromeStage, type ChromeState } from "./chromeStage";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { INTRO_MS, IntroScreen } from "./components/IntroScreen";
import { introForChrome } from "./introForChrome";
import { playIntroSting } from "./introSting";
import { resume, rememberClip, rememberSong } from "./web/resume";
import { atLeast, KEY_AI_VERSION } from "./web/kumaKey";
import { WEB_MODE } from "./web/mode";
import "./App.css";

type PlaybackInfo = NowPlaying & {
  channels: ChannelInfo[];
  generation: number;
  start_offset: number;
  transition_point: number;
  /** Beats per minute at the first note, at the file's own tempo. */
  bpm: number;
  /** Speed the song started at. */
  speed: number;
  /** Where lyrics and notes end, in song seconds. */
  song_end?: { final_line_end_s: number; last_note_end_s: number };
};

/**
 * Song time to start fading into the next song: after the last lyric, and
 * `crossfadeSeconds` of real time before the last note at `speed`.
 */
function handoffPoint(info: PlaybackInfo, crossfadeSeconds: number, speed: number) {
  if (!info.song_end) return info.transition_point;
  const { final_line_end_s, last_note_end_s } = info.song_end;
  return Math.max(final_line_end_s, Math.max(0, last_note_end_s - crossfadeSeconds * speed));
}

type ChannelInfo = {
  channel: number;
  note_count: number;
  program: number | null;
  is_likely_melody: boolean;
};

type PlayOptions = {
  youtubeHandoff?: boolean;
  keepYouTubeUntilReady?: boolean;
  youtubeFade?: Promise<void>;
  skipStop?: boolean;
  /** The host cut the song short: fade it out instead of stopping dead. */
  fade?: boolean;
};
type DeckSwitched = { generation: number; now_playing: PlaybackInfo };

function readSynthFx(): SynthFx {
  try {
    const value = JSON.parse(localStorage.getItem("mixer.synthFx") ?? "null") as Partial<SynthFx> | null;
    const percent = (candidate: unknown) =>
      typeof candidate === "number" && Number.isFinite(candidate)
        ? Math.max(0, Math.min(200, Math.round(candidate)))
        : 100;
    const kit = value?.drumKit;
    return {
      reverb: percent(value?.reverb),
      chorus: percent(value?.chorus),
      drumKit: typeof kit === "number" && kit >= 0 && kit < 128 ? kit : null,
    };
  } catch {
    return DEFAULT_SYNTH_FX;
  }
}

function readEq(name: string): EqGains {
  try {
    return readEqGains(JSON.parse(localStorage.getItem(name) ?? "null"));
  } catch {
    return [...FLAT_EQ];
  }
}


function useStored(name: string, fallback = "") {
  const [value, setValue] = useState(() => localStorage.getItem(name) ?? fallback);
  useEffect(() => localStorage.setItem(name, value), [name, value]);
  return [value, setValue] as const;
}

function App() {
  const theme = useTheme();
  const [root, setRoot] = useStored("ncnRoot");
  const [soundfont, setSoundfont] = useStored("soundfont");
  const [soundfontChoices, setSoundfontChoices] = useState<string[]>([]);
  const [drumKits, setDrumKits] = useState<DrumKit[]>([]);
  const [synthFx, setSynthFx] = useState<SynthFx>(readSynthFx);
  // Reading a SoundFont takes a moment, so wait until the path stops changing.
  useEffect(() => {
    if (!/\.sf2$/i.test(soundfont.trim())) {
      setSoundfontChoices([]);
      setDrumKits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void invoke<string[]>("list_soundfonts", { soundfont })
        .then(setSoundfontChoices)
        .catch(() => setSoundfontChoices([]));
      void invoke<DrumKit[]>("list_drum_kits", { soundfont })
        .then(setDrumKits)
        .catch(() => setDrumKits([]));
    }, 600);
    return () => window.clearTimeout(timer);
  }, [soundfont]);
  useEffect(() => {
    localStorage.setItem("mixer.synthFx", JSON.stringify(synthFx));
    void invoke("set_synth_fx", { reverb: synthFx.reverb, chorus: synthFx.chorus, drumKit: synthFx.drumKit }).catch(
      (error) => setMessage(`ตั้งค่าเสียงดนตรีไม่ได้: ${error}`),
    );
  }, [synthFx]);
  const [ytKey, setYtKey] = useStored("youtubeKey");
  const [banner, setBanner] = useStored("stage.banner", "สวัสดีปีใหม่ 2570");
  const [sidebar, setSidebar] = useStored("layout.sidebar", "open");
  const sidebarOpen = sidebar !== "closed";
  const toggleSidebar = useCallback(
    () => setSidebar((value) => (value === "closed" ? "open" : "closed")),
    [setSidebar],
  );
  const [volume, setVolume] = useState(() => {
    const stored = Number(localStorage.getItem("volume") ?? "100");
    return Number.isFinite(stored) ? Math.max(0, Math.min(100, stored)) : 100;
  });
  const [paused, setPaused] = useState(resume.midi?.paused ?? resume.video?.startPaused ?? false);
  const [midiEq, setMidiEq] = useState<EqGains>(() => readEq("mixer.eq.midi"));
  const [youtubeEq, setYoutubeEq] = useState<EqGains>(() => readEq("mixer.eq.youtube"));
  // A/B: while on, both outputs play flat but the settings stay as they are.
  const [eqBypass, setEqBypass] = useState(false);
  const eqBypassRef = useRef(eqBypass);
  eqBypassRef.current = eqBypass;
  const [vocalCut, setVocalCut] = useState(0);
  // The cut the singer button brings back; the mixer slider sets it.
  const lastVocalCut = useRef(100);
  if (vocalCut > 0) lastVocalCut.current = vocalCut;
  const [vocalAi, setVocalAi] = useState(
    () => localStorage.getItem("mixer.vocalAi") !== "false",
  );
  const [aiState, setAiState] = useState<AiState>("off");
  const [muteGuide, setMuteGuide] = useState(
    () => localStorage.getItem("mixer.muteGuide") === "true",
  );
  const [mutedChannels, setMutedChannels] = useState<number[]>([]);
  // Even loudness across songs (MIDI measured per song, YouTube via
  // setVolume). On unless the host turned it off.
  const [loudness, setLoudness] = useState(
    () => localStorage.getItem("mixer.loudness") !== "false",
  );
  const [liveKey, setLiveKey] = useState<{ generation: number; key: string } | null>(null);
  const [songs, setSongs] = useState<SongEntry[]>([]);
  // True while list_songs scans the library; a first scan of a large one takes minutes.
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [playing, setPlaying] = useState<PlaybackInfo | null>((resume.midi?.info as PlaybackInfo | undefined) ?? null);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [currentMidi, setCurrentMidi] = useState<
    (QueueItem & { kind: "midi" }) | null
  >(resume.midi?.item ?? null);
  const [now, setNow] = useState(resume.midi?.now ?? 0);
  // Each message gets its own id, so the same text twice still shows twice.
  const [toast, setToast] = useState({ text: "", id: 0 });
  const setMessage = useCallback(
    (text: string) => setToast((current) => ({ text, id: current.id + 1 })),
    [],
  );
  const message = toast.text;
  const [video, setVideo] = useState<StageVideo | null>(resume.video ?? null);
  const [videoPitch, setVideoPitch] = useState(() => midiPitch(resume.video?.item.pitch));
  // The clip's speed in effect, and the speeds it offers (null until ready).
  const [videoTempo, setVideoTempo] = useState(1);
  const [videoRates, setVideoRates] = useState<number[] | null>(null);
  const videoTempoWanted = useRef(1);
  const [transitionMode, setTransitionMode] = useState<TransitionMode>(() => {
    const saved = localStorage.getItem("transitionMode");
    return saved === "Off" || saved === "Gapless" || saved === "SmartNonstop" || saved === "Intro" ? saved : "Intro";
  });
  const transitionModeRef = useRef(transitionMode);
  transitionModeRef.current = transitionMode;
  // With "Intro": who sings now, laid over the start of their song. The music never waits for it.
  const [intro, setIntro] = useState<QueueItem | null>(null);
  const introTimer = useRef(0);
  const [crossfadeSeconds, setCrossfadeSeconds] = useState(4);
  const [preparedNext, setPreparedNext] = useState<QueueItem | null>(null);
  const [busy, setBusy] = useState(false);
  // The TV stage window (docs/PLAN-gaps.md G1). While it is open it holds
  // the YouTube clip; this window shows the clip's cover instead.
  const [stageOpen, setStageOpen] = useState(false);
  const stageOpenRef = useRef(false);
  const [stageAi, setStageAi] = useState<AiState>("off");
  // "Pause after this song": the queue waits on the idle screen until resumed.
  const [queueHeld, setQueueHeldState] = useState(false);
  const queueHeldRef = useRef(false);
  function setQueueHeld(value: boolean) {
    queueHeldRef.current = value;
    setQueueHeldState(value);
  }
  /** Hold the queue after this song, or let it play on (starting now if idle). */
  function toggleHold(value = !queueHeldRef.current) {
    setQueueHeld(value);
    setMessage(value ? "จบเพลงนี้แล้วจะพักคิวไว้ที่หน้าแรก" : "เล่นคิวต่อแล้ว");
    if (!value && !playingRef.current && !videoRef.current && !starting.current && queueRef.current.length > 0) {
      void nextRef.current();
    }
  }
  // On the Mac, clips play in a Chrome window so key, EQ and vocal cut work
  // (docs/PLAN-youtube-chrome.md). Off, or Chrome missing: the built-in player.
  const [chromeWanted, setChromeWanted] = useState(
    () => CHROME_STAGE_USEFUL && localStorage.getItem("youtubeViaChrome") !== "false",
  );
  const [chromeState, setChromeState] = useState<ChromeState>("off");
  const chromeActive = chromeWanted && chromeState !== "error";
  const chromeActiveRef = useRef(chromeActive);
  chromeActiveRef.current = chromeActive;
  setYouTubeAudioAvailable(chromeActive);
  const videoRef = useRef(video);
  videoRef.current = video;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const eqFrame = useRef<number | null>(null);
  const queuedEq = useRef<{ source: MixerSource; gains: EqGains } | null>(null);
  const confirmedEq = useRef({ midi: midiEq, youtube: youtubeEq });
  const confirmedVocalCut = useRef(0);
  // Guards against two starts at once (double click, or end of song).
  const starting = useRef(false);
  // Bumped on every start and stop, so a delayed skip never hits a newer song.
  const run = useRef(0);
  // The item currently loaded into the player, for the hub snapshot.
  const playingItem = useRef<QueueItem | null>(resume.midi?.item ?? resume.video?.item ?? null);
  // The guest request currently being played, so status PATCHes stay ordered.
  const activeRequest = useRef<string | null>(playingItem.current?.requestId ?? null);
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
    const heard = eqBypassRef.current ? FLAT_EQ : gains;
    if (source === "midi") {
      await invoke("set_eq", { bands: heard });
    } else {
      sendEmbedCommand(youtubePlayerRef.current, "eq", { gains: heard });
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

  // The vocal-removal worker runs in the window that holds the clip.
  // With Chrome the clip, and so the worker, stays in Chrome whichever window shows lyrics.
  // In the browser the KUMA Key extension runs it beside the clip.
  const [keyExtension, setKeyExtension] = useState<{ version: string; ai: AiState } | null>(null);
  const clipAiState = WEB_MODE ? keyExtension?.ai ?? "off" : stageOpen && !chromeActive ? stageAi : aiState;
  // Left-right stands in until the network is ready, and if it cannot run.
  const vocalEngine = vocalAi && (WEB_MODE || clipAiState === "ready") ? "ai" : "classic";

  function sendVocals() {
    sendEmbedCommand(youtubePlayerRef.current, "vocals", {
      amount: vocalCut / 100,
      engine: vocalEngine,
    });
    setAiAmount(vocalCut / 100);
  }

  function isSameMidi(item: QueueItem) {
    return item.kind === "midi" &&
      currentMidi?.kind === "midi" &&
      item.folder === currentMidi.folder &&
      item.id === currentMidi.id;
  }

  function hideIntro() {
    window.clearTimeout(introTimer.current);
    setIntro(null);
  }

  /** Introduces the singer over the song that is starting, with a hit to land the change. */
  function showIntro(item: QueueItem) {
    if (transitionModeRef.current !== "Intro") return;
    window.clearTimeout(introTimer.current);
    setIntro(item);
    playIntroSting(volume);
    const started = performance.now();
    const finish = () => {
      // A clip takes a moment to load: stay until its picture is there, not on an empty stage.
      const loading = item.kind === "youtube" && !youtubePlayerRef.current && performance.now() - started < INTRO_MS + 2500;
      if (loading) introTimer.current = window.setTimeout(finish, 100);
      else setIntro(null);
    };
    introTimer.current = window.setTimeout(finish, INTRO_MS);
  }
  const showIntroRef = useRef(showIntro);
  showIntroRef.current = showIntro;

  /** Takes the intro away before the first line is sung. */
  function limitIntro(info: PlaybackInfo, speed: number, playedMs = 0) {
    // Many files open with a credit such as "...Nick_Karaoke...", which nobody sings.
    const credit = /^\s*\.{2}|karaoke/i;
    const first = info.lines.find(
      (line) => line.segments.length > 0 && !credit.test(line.segments.map((segment) => segment.text).join("")),
    )?.segments[0]?.start;
    if (first === undefined) return;
    const lead = ((first - info.start_offset) / speed) * 1000 - 700 - playedMs;
    if (lead >= INTRO_MS) return;
    window.clearTimeout(introTimer.current);
    introTimer.current = window.setTimeout(() => setIntro(null), Math.max(playedMs > 0 ? 0 : 900, lead));
  }

  async function stop() {
    run.current += 1;
    hideIntro();
    transitioning.current = false;
    preparedNextRef.current = null;
    setPreparedNext(null);
    youtubePlayerRef.current = null;
    await invoke("stop_song");
    playingItem.current = null;
    activeRequest.current = null;
    setPaused(false);
    setPlaying(null);
    setCurrentMidi(null);
    setVideo(null);
    setVideoRates(null);
    setMutedChannels([]);
  }

  /** Fades whatever is sounding, so a skipped song does not stop dead. */
  async function fadeOutCurrent() {
    const player = youtubePlayerRef.current;
    if (videoRef.current && player) {
      await rampYouTubeVolume(player, effectiveLevel(), 0, 400).catch(() => undefined);
    } else if (playingRef.current) {
      await invoke("fade_out", { seconds: 0.4 }).catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  async function play(item: QueueItem, options: PlayOptions = {}) {
    if (starting.current) return;
    starting.current = true;
    // Not for singing the same song again from the top.
    const again = item.requestId ? item.requestId === activeRequest.current : item === playingItem.current || isSameMidi(item);
    if (!again) showIntro(item);
    if (options.fade && !options.skipStop && (playingRef.current || videoRef.current)) await fadeOutCurrent();
    run.current += 1;
    transitioning.current = false;
    preparedNextRef.current = null;
    setPreparedNext(null);
    const requestId = item.requestId ?? null;
    const sameRequest = requestId !== null && requestId === activeRequest.current;
    const sameMidi = isSameMidi(item);
    const nextManualMutes = sameMidi ? mutedChannels : [];
    activeRequest.current = requestId;
    playingItem.current = item;
    setBusy(true);
    setMessage("");
    setPaused(false);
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
        setVideoPitch(midiPitch(item.pitch));
        videoTempoWanted.current = songTempo(item.tempo);
        setVideoTempo(1);
        setVideoRates(null);
        setVideo({
          videoId: item.videoId,
          run: Date.now(),
          rampOnReady: !!options.youtubeHandoff,
          item,
        });
        if (!sameRequest && requestId) {
          notifyPlaybackRef.current("Ready", requestId);
          notifyPlaybackRef.current("Playing", requestId);
        }
        return;
      }
      setMessage("กำลังโหลดเพลง...");
      const pitch = midiPitch(item.pitch);
      const tempo = songTempo(item.tempo);
      const info = await invoke<PlaybackInfo>("play_song", {
        root,
        folder: item.folder,
        id: item.id,
        lyr: item.lyr,
        cur: item.cur,
        soundfont,
        pitch,
        speed: tempo,
        mutedChannels: nextManualMutes,
        muteGuide,
      });
      if (options.youtubeFade) await options.youtubeFade.catch(() => undefined);
      setNow(info.start_offset);
      setPlaying(info);
      if (!again) limitIntro(info, tempo);
      setCurrentMidi({ ...item, pitch, tempo });
      setMutedChannels(nextManualMutes);
      playingItem.current = { ...item, pitch, tempo };
      if (options.keepYouTubeUntilReady) {
        youtubePlayerRef.current = null;
        setVideo(null);
      }
      setMessage(
        info.pitch_applied === false
          ? "ไฟล์เพลงนี้เสียบางส่วน ปรับคีย์และปิดช่องเสียงไม่ได้"
          : "",
      );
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

  function requestPlayingPitchChange(pitch: number) {
    // YouTube shifts live in the embed, so there is nothing to restart.
    if (video) {
      setVideoPitch(midiPitch(pitch));
      sendEmbedCommand(youtubePlayerRef.current, "key", { semitones: midiPitch(pitch) });
      // The phones read the key from here.
      if (playingItem.current) playingItem.current = { ...playingItem.current, pitch: midiPitch(pitch) };
      return;
    }
    if (!currentMidi || busy || starting.current) return;
    const item = { ...currentMidi, pitch: midiPitch(pitch) };
    setCurrentMidi(item);
    playingItem.current = item;
  }

  /** Steps the playing song's speed one notch slower (-1) or faster (1). */
  function requestPlayingTempoStep(direction: 1 | -1) {
    if (video) {
      const player = youtubePlayerRef.current;
      if (!player || !videoRates || videoRates.length < 2) return;
      applyVideoTempo(player, steppedRate(videoRates, videoTempo, direction));
      return;
    }
    if (!currentMidi || busy || starting.current) return;
    const tempo = songTempo(songTempo(currentMidi.tempo) + direction * TEMPO_STEP);
    const item = { ...currentMidi, tempo };
    setCurrentMidi(item);
    playingItem.current = item;
  }

  // A clip plays only at the speeds YouTube offers for it, so the nearest one
  // is used and the speed shown is the one the player reports.
  function applyVideoTempo(player: YouTubeController, wanted: number, announce = false) {
    videoTempoWanted.current = wanted;
    const rates = youtubeRates(player);
    setVideoRates(rates);
    if (rates.length < 2) {
      setVideoTempo(1);
      if (announce && wanted !== 1) {
        setMessage("คลิปนี้ปรับความเร็วไม่ได้ เล่นความเร็วปกติ");
      }
      return;
    }
    const rate = nearestRate(rates, wanted);
    try {
      player.setPlaybackRate(rate);
    } catch {
      // The confirmation below shows whatever speed is really in effect.
    }
    setVideoTempo(rate);
    if (announce && Math.abs(rate - wanted) > 1e-9) {
      setMessage(`YouTube ไม่มีความเร็ว ${tempoLabel(wanted)} ใช้ ${tempoLabel(rate)} แทน`);
    }
    window.setTimeout(() => {
      if (youtubePlayerRef.current !== player) return;
      try {
        const actual = player.getPlaybackRate();
        if (Number.isFinite(actual) && actual > 0) setVideoTempo(actual);
      } catch {
        // The player went away.
      }
    }, 400);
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
    held: queueHeldRef,
  });
  const nextRef = useRef(next);
  nextRef.current = next;

  useEffect(() => {
    localStorage.setItem("transitionMode", transitionMode);
    if (transitionMode === "Off") {
      preparedNextRef.current = null;
      setPreparedNext(null);
    }
    void invoke("set_transition", {
      // The intro is laid over an ordinary nonstop change.
      mode: transitionMode === "Intro" ? "SmartNonstop" : transitionMode,
      crossfadeS: crossfadeSeconds,
    }).catch((error) => setMessage(`ตั้งค่าการเปลี่ยนเพลงไม่ได้: ${error}`));
  }, [transitionMode, crossfadeSeconds]);

  useEffect(() => {
    void invoke("set_eq", { bands: midiEq }).catch((error) =>
      setMessage(`ตั้งค่า EQ ไม่ได้: ${error}`),
    );
  }, []);

  const firstBypass = useRef(true);
  useEffect(() => {
    if (firstBypass.current) {
      firstBypass.current = false;
      return;
    }
    void sendEqNow("midi", midiEq).catch((error) => setMessage(`ตั้งค่า EQ ไม่ได้: ${error}`));
    void sendEqNow("youtube", youtubeEq);
  }, [eqBypass]);

  useEffect(() => watchAi(setAiState), []);

  useEffect(() => {
    localStorage.setItem("mixer.vocalAi", String(vocalAi));
  }, [vocalAi]);

  // Loading takes a GPU and 40 MB, so wait until someone asks for a cut.
  const aiWanted = !WEB_MODE && YOUTUBE_AUDIO_AVAILABLE && vocalAi && vocalCut > 0 && !!video;
  useEffect(() => setAiInChrome(chromeActive), [chromeActive]);
  useEffect(() => {
    if (aiWanted && (!stageOpen || chromeActive)) startAi();
  }, [aiWanted, stageOpen, chromeActive]);

  useEffect(() => {
    if (aiState === "ready" && video && (!stageOpenRef.current || chromeActiveRef.current)) connectAi();
  }, [aiState]);

  useEffect(() => {
    if (video) sendVocals();
  }, [vocalCut, vocalEngine]);

  useEffect(() => {
    localStorage.setItem("mixer.muteGuide", String(muteGuide));
  }, [muteGuide]);

  useEffect(() => {
    localStorage.setItem("mixer.loudness", String(loudness));
    setYouTubeLoudness(youtubePlayerRef.current, loudness);
    void invoke("set_loudness", { enabled: loudness }).catch((error) =>
      setMessage(`ตั้งความดังสม่ำเสมอไม่ได้: ${error}`),
    );
  }, [loudness]);

  // Status from the clip's embed, in this window or forwarded by the TV.
  function handleEmbedStatus(status: YouTubeEmbedStatus) {
    if (WEB_MODE && status.version) {
      const { version, ai = "off" } = status;
      keyExtensionFound();
      setKeyExtension((current) => (current?.version === version && current.ai === ai ? current : { version, ai }));
      // It starts with every clip, with nothing set.
      if (status.type === "ready") sendClipSoundRef.current();
    }
    if (status.type === "error") {
      setMessage(`ปรับเสียงไม่ได้: ${status.message ?? "เกิดข้อผิดพลาด"}`);
      setYoutubeEq(confirmedEq.current.youtube);
      localStorage.setItem("mixer.eq.youtube", JSON.stringify(confirmedEq.current.youtube));
      setVocalCut(confirmedVocalCut.current);
    }
    if (status.aiError) {
      setMessage(`ใช้ AI กับคลิปนี้ไม่ได้ ตัดแบบซ้าย-ขวาแทน: ${status.aiError}`);
    }
    if (status.pitchError) {
      setVideoPitch(0);
      setMessage(`ปรับคีย์ YouTube ไม่ได้ เล่นคีย์เดิม: ${status.pitchError}`);
    }
    if (status.type === "status" || status.type === "ready") {
      if (status.eq && !eqBypassRef.current) confirmedEq.current.youtube = status.eq;
      if (typeof status.vocalCut === "number") confirmedVocalCut.current = status.vocalCut * 100;
    }
  }

  const sendClipSoundRef = useRef<() => void>(() => undefined);
  useEffect(() => onEmbedStatus(handleEmbedStatus), []);

  // In the browser, keep what plays, so that a reloaded page carries on (web/resume.ts).
  useEffect(() => {
    if (WEB_MODE) rememberSong(currentMidi);
  }, [currentMidi]);
  useEffect(() => {
    if (!WEB_MODE) return;
    if (!video) {
      rememberClip(null, 0, false);
      return;
    }
    const timer = window.setInterval(() => {
      const player = youtubePlayerRef.current;
      if (player) rememberClip(video, player.getCurrentTime() || 0, pausedRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [video]);
  // The extension answers within a moment of the clip loading, if it is installed.
  useEffect(() => {
    if (!WEB_MODE || !video || keyExtension) return;
    const timer = window.setTimeout(
      () => setMessage("Chrome นี้ยังไม่มีส่วนเสริม KUMA Key คลิปเล่นได้ แต่ปรับคีย์กับตัดเสียงร้องไม่ได้"),
      12_000,
    );
    return () => window.clearTimeout(timer);
  }, [video, keyExtension]);

  // Apply key, speed and mute changes to the song that is already playing.
  const liveMutes = mutedFor(playing?.channels ?? null).join(",");
  const livePitch = currentMidi ? midiPitch(currentMidi.pitch) : null;
  const liveTempo = currentMidi ? songTempo(currentMidi.tempo) : null;
  const liveTempoRef = useRef(1);
  liveTempoRef.current = liveTempo ?? 1;
  useEffect(() => {
    if (!playing || livePitch === null) return;
    const { generation } = playing;
    void invoke<string>("set_live", {
      generation,
      pitch: livePitch,
      mutedChannels: liveMutes ? liveMutes.split(",").map(Number) : [],
      speed: liveTempo ?? 1,
    })
      .then((key) => setLiveKey({ generation, key }))
      .catch((error) => setMessage(`ปรับคีย์ ความเร็ว หรือช่องเสียงไม่ได้: ${error}`));
  }, [playing, livePitch, liveMutes, liveTempo]);

  // Keep the backend's prepared song equal to the head of the queue. Calls are
  // chained so a slow prepare cannot overtake a later change.
  const nextHead = queue[0];
  const preparing = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    const item = nextHead;
    const prepared =
      playing && transitionMode !== "Off" && !queueHeld && item?.kind === "midi"
        ? { item, sourceGeneration: playing.generation }
        : null;
    preparedNextRef.current = prepared;
    setPreparedNext(null);
    preparing.current = preparing.current.then(async () => {
      if (preparedNextRef.current !== prepared) return;
      try {
        if (!prepared || prepared.item.kind !== "midi") {
          await invoke("cancel_next");
          return;
        }
        await invoke("prepare_next", {
          root,
          folder: prepared.item.folder,
          id: prepared.item.id,
          soundfont,
          pitch: midiPitch(prepared.item.pitch),
          speed: songTempo(prepared.item.tempo),
          mutedChannels: [],
          muteGuide,
        });
        if (preparedNextRef.current === prepared) setPreparedNext(prepared.item);
      } catch (error) {
        if (preparedNextRef.current !== prepared) return;
        preparedNextRef.current = null;
        setMessage(`เตรียมเพลงถัดไปไม่ได้: ${error}`);
      }
    });
  }, [playing?.generation, nextHead, transitionMode, muteGuide, queueHeld]);

  // The crossfade to the prepared song has begun: its singer steps up now.
  useEffect(() => {
    const unlisten = listen("deck-switching", () => {
      const next = preparedNextRef.current?.item;
      if (next) showIntroRef.current(next);
    });
    return () => void unlisten.then((remove) => remove());
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<DeckSwitched>("deck-switched", (event) => {
      const prepared = preparedNextRef.current;
      const info = event.payload.now_playing;
      if (disposed || !info) return;
      if (playingRef.current?.generation === event.payload.generation) return;
      // The backend has already moved to the new song. Always follow it, even
      // when the queue changed meanwhile: otherwise key, speed and channel
      // mutes would keep going to the song that just ended (issue 12).
      const item =
        prepared && prepared.item.kind === "midi" ? prepared.item : null;
      preparedNextRef.current = null;
      setPreparedNext(null);
      if (item) {
        updateQueue((items) =>
          items[0] === item || (items[0] && sameQueueSong(items[0], item)) ? items.slice(1) : items,
        );
        playingItem.current = item;
        activeRequest.current = item.requestId ?? null;
        setCurrentMidi({ ...item, pitch: midiPitch(item.pitch), tempo: songTempo(item.tempo) });
        // The intro went up when the crossfade began; the new song has played that long.
        void invoke<{ seconds: number } | null>("position")
          .then((at) => limitIntro(info, songTempo(item.tempo), Math.max(1, (at?.seconds ?? 0) * 1000)))
          .catch(() => undefined);
      } else {
        setCurrentMidi((current) => (current ? { ...current, pitch: 0, tempo: 1 } : current));
      }
      setPlaying(info);
      setMutedChannels([]);
      setPaused(false);
      setNow(info.start_offset);
      transitioning.current = false;
      if (item?.requestId) {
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
      // Clip seconds pass faster or slower than real ones at another speed.
      let rate = 1;
      try {
        rate = player.getPlaybackRate() || 1;
      } catch {
        rate = 1;
      }
      const remaining = (duration - current) / rate;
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
    // G5: the singer's phone may pause or drop the guide melody of their own
    // song; the backend only sends this while that song is playing.
    guestControl: (action) => {
      if (action === "pause" && !paused) void togglePause();
      else if (action === "resume" && paused) void togglePause();
      else if (action === "guide_off" && !vocalOff) toggleVocal();
      else if (action === "guide_on" && vocalOff) toggleVocal();
      const label = {
        pause: "พักเพลง",
        resume: "เล่นต่อ",
        guide_off: "ปิดทำนองนำ",
        guide_on: "เปิดทำนองนำ",
      }[action];
      setMessage(`ผู้ร้องสั่งจากมือถือ: ${label}`);
    },
    guestKey: (pitch) => {
      if (!canShiftKey || busy) return;
      requestPlayingPitchChange(pitch);
      setMessage(`ผู้ร้องปรับคีย์จากมือถือ: ${pitch > 0 ? "+" : ""}${pitch}`);
    },
    applySetting: (setting) => {
      applyHostSetting(setting);
      setMessage(`แอดมินปรับจากแท็บเล็ต: ${settingLabel(setting)}`);
    },
    getSettings: hostSettings,
  });

  // G7: a tablet on the admin page changes these through `setting` commands.
  function applyHostSetting(setting: HostSetting) {
    switch (setting.key) {
      case "volume":
        setVolume(setting.value);
        break;
      case "vocal_cut":
        setVocalCut(setting.value);
        break;
      case "pitch":
        if (canShiftKey && !busy) requestPlayingPitchChange(setting.value);
        break;
      case "tempo":
        if (video) {
          const player = youtubePlayerRef.current;
          if (player) applyVideoTempo(player, setting.value, true);
        } else if (currentMidi && !busy && !starting.current) {
          const item = { ...currentMidi, tempo: songTempo(setting.value) };
          setCurrentMidi(item);
          playingItem.current = item;
        }
        break;
      case "reverb":
        setSynthFx((fx) => ({ ...fx, reverb: setting.value }));
        break;
      case "chorus":
        setSynthFx((fx) => ({ ...fx, chorus: setting.value }));
        break;
      case "drum_kit":
        setSynthFx((fx) => ({ ...fx, drumKit: setting.value }));
        break;
      case "guide":
        setMuteGuide(!setting.value);
        break;
      case "paused":
        if (setting.value !== paused && (playing || video)) void togglePause();
        break;
      case "eq_preset": {
        const preset = EQ_PRESETS.find((entry) => entry.label === setting.value);
        if (preset) onEqChange(video ? "youtube" : "midi", preset.gains);
        break;
      }
      case "theme":
        saveThemeSettings({ ...readThemeSettings(), id: setting.value });
        break;
      case "hold":
        toggleHold(setting.value);
        break;
      case "banner":
        setBanner(setting.value);
        break;
    }
  }

  function hostSettings(): HostSettingsSnapshot {
    const source = video ? "youtube" : currentMidi ? "midi" : null;
    const gains = video ? youtubeEq : midiEq;
    const preset = EQ_PRESETS.find((entry) => entry.gains.every((gain, index) => gain === gains[index]));
    return {
      volume,
      vocal_cut: vocalCut,
      pitch: video ? videoPitch : currentMidi ? midiPitch(currentMidi.pitch) : 0,
      ...(video ? (videoTempo >= 0.7 && videoTempo <= 1.3 ? { tempo: videoTempo } : {}) : currentMidi ? { tempo: songTempo(currentMidi.tempo) } : {}),
      reverb: synthFx.reverb,
      chorus: synthFx.chorus,
      drum_kit: synthFx.drumKit,
      guide: !muteGuide,
      paused,
      hold: queueHeldRef.current,
      ...(preset ? { eq_preset: preset.label } : {}),
      theme: theme.id,
      theme_colors: {
        stage: theme.palette.stage,
        on_stage: theme.palette.onStage,
        primary: theme.palette.primary,
        accent: theme.palette.highlight ?? theme.palette.accent,
        bg: theme.palette.bg,
        ink: theme.palette.ink,
      },
      banner: banner.slice(0, 80),
      source,
      eq_presets: EQ_PRESETS.map((entry) => entry.label),
      drum_kits: drumKits.slice(0, 128).map((kit) => ({ program: kit.program, name: kit.name.slice(0, 40) })),
    };
  }
  notifyPlaybackRef.current = sync.notifyPlayback;

  // Natural completion or a manual skip both count as "Completed" for the
  // guest request the song carried.
  function advance() {
    const finished = playingItem.current;
    if (finished?.requestId) {
      notifyPlaybackRef.current("Completed", finished.requestId);
    }
    void next({ fade: true });
  }

  function skipFailed(message: string) {
    setMessage(message);
    const failed = run.current;
    setTimeout(() => {
      if (run.current === failed && queueRef.current.length > 0) next();
    }, 5000);
  }

  useEffect(() => {
    const saved = { root: localStorage.getItem("ncnRoot"), soundfont: localStorage.getItem("soundfont") };
    invoke<[string | null, string | null]>("defaults", saved).then(([ncn, sf2]) => {
      if (ncn) setRoot(ncn);
      if (sf2) setSoundfont(sf2);
      const folder = ncn ?? saved.root;
      const font = sf2 ?? saved.soundfont;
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
          !queueHeldRef.current &&
          nextItem?.kind === "youtube" &&
          lyricSeconds >= handoffPoint(playing, crossfadeSeconds, liveTempoRef.current)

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
          if (preparedNextRef.current) {
            // The player changes over by itself. If it somehow does not, never leave the room silent.
            const ended = playing.generation;
            window.setTimeout(() => {
              if (playingRef.current?.generation === ended && !starting.current && !pausedRef.current) void nextRef.current();
            }, 7000);
            return;
          }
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
      setLibraryLoading(true);
      setMessage("กำลังอ่านคลังเพลง…");
      let found: SongEntry[];
      try {
        found = await invoke<SongEntry[]>("list_songs", { root: folder });
      } finally {
        setLibraryLoading(false);
      }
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
  const [tv, setTv] = useState(false);
  // One-screen mode: with the console hidden, typing opens song search on the stage.
  const [quick, setQuick] = useState<string | null>(null);
  const quickRef = useRef(quick);
  quickRef.current = quick;
  const consoleHiddenRef = useRef(false);
  const tvRef = useRef(tv);
  tvRef.current = tv;
  // In fullscreen the controls hide until the mouse moves or a key is pressed.
  const [awake, setAwake] = useState(true);

  async function toggleFull(value = !full) {
    setFull(value);
    try {
      await getCurrentWindow().setFullscreen(value);
    } catch {
      // Outside the desktop app only the layout changes.
    }
  }

  // Chrome leaves fullscreen by itself on Esc.
  useEffect(() => {
    if (!WEB_MODE) return;
    const onChange = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!full) {
      setAwake(true);
      return;
    }
    let timer = 0;
    const wake = () => {
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAwake(false), 2500);
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [full]);

  async function togglePause() {
    if (busy || starting.current) return;
    if (video) {
      const player = youtubePlayerRef.current;
      if (!player) return;
      if (paused) player.playVideo();
      else player.pauseVideo();
      setPaused(!paused);
      return;
    }
    if (!playing) return;
    const next = !paused;
    try {
      await invoke("set_paused", { paused: next });
      setPaused(next);
    } catch (error) {
      setMessage(`พักเพลงไม่ได้: ${error}`);
    }
  }

  function restart() {
    if (busy || starting.current) return;
    if (video) {
      const player = youtubePlayerRef.current;
      player?.seekTo(0, true);
      player?.playVideo();
      setPaused(false);
      return;
    }
    if (currentMidi) void play(currentMidi);
  }

  useEffect(() => {
    localStorage.setItem("volume", String(volume));
    setYouTubeLevel(youtubePlayerRef.current, volume);
    // Squared, so the slider feels even across its range.
    void invoke("set_volume", { volume: (volume / 100) ** 2 }).catch((error) =>
      setMessage(`ปรับความดังไม่ได้: ${error}`),
    );
  }, [volume]);

  function sendClipSound() {
    const player = youtubePlayerRef.current;
    sendEmbedCommand(player, "key", { semitones: videoPitch });
    sendEmbedCommand(player, "eq", { gains: eqBypassRef.current ? FLAT_EQ : youtubeEq });
    if (!stageOpenRef.current || chromeActiveRef.current) connectAi();
    sendVocals();
  }
  sendClipSoundRef.current = sendClipSound;

  function youtubeReady(player: YouTubeController) {
    youtubePlayerRef.current = player;
    sendClipSound();
    applyVideoTempo(player, videoTempoWanted.current, true);
  }

  // Some clips list their speeds only once they play.
  function recheckVideoRates(isPlaying: boolean) {
    const player = youtubePlayerRef.current;
    const known = !!videoRates && videoRates.length > 1;
    if (isPlaying && player && !known && youtubeRates(player).length > 1) {
      applyVideoTempo(player, videoTempoWanted.current, true);
    }
  }

  // ───── TV stage window ─────
  const stageStateRef = useRef<StageState | null>(null);

  function forwardEmbed(command: string, payload: Record<string, unknown>) {
    const run = videoRef.current?.run;
    if (run !== undefined) emitStage("stage-command", { type: "embed", run, command, payload });
  }

  /** Starts the clip again in the window that now shows it, where it was. */
  function moveClip() {
    const current = videoRef.current;
    if (!current) return;
    const at = youtubePlayerRef.current?.getCurrentTime() ?? current.startAt ?? 0;
    youtubePlayerRef.current = null;
    setVideo({
      ...current,
      run: Date.now(),
      rampOnReady: false,
      startAt: Number.isFinite(at) ? Math.max(0, at) : 0,
      startPaused: pausedRef.current,
    });
  }

  function enterStage() {
    if (stageOpenRef.current) return;
    stageOpenRef.current = true;
    setStageOpen(true);
    // With Chrome the clip stays in Chrome; the TV window shows lyrics only.
    if (chromeActiveRef.current) return;
    setEmbedSink(forwardEmbed);
    moveClip();
  }

  function leaveStage() {
    if (!stageOpenRef.current) return;
    stageOpenRef.current = false;
    if (!chromeActiveRef.current) setEmbedSink(null);
    setStageAi("off");
    // Stop the clip there before it starts here, so it never plays twice.
    if (stageStateRef.current) emitStage("stage-state", { ...stageStateRef.current, video: null });
    stageStateRef.current = null;
    setStageOpen(false);
    if (!chromeActiveRef.current) moveClip();
  }

  async function openStage() {
    if (stageOpenRef.current) {
      void invoke("open_stage_window").catch(() => undefined);
      return;
    }
    enterStage();
    try {
      const fullscreen = await invoke<boolean>("open_stage_window");
      if (!fullscreen) {
        setMessage("ไม่พบจอที่ 2 เปิดจอทีวีเป็นหน้าต่างแทน ลากไปที่ทีวีแล้วกด F ที่หน้าต่างนั้น");
      }
    } catch (error) {
      leaveStage();
      setMessage(`เปิดจอทีวีไม่ได้: ${error}`);
    }
  }

  function closeStage() {
    leaveStage();
    void invoke("close_stage_window").catch((error) => setMessage(`ปิดจอทีวีไม่ได้: ${error}`));
  }

  function toggleStage() {
    if (stageOpenRef.current) closeStage();
    else void openStage();
  }

  // Listeners are registered once and reach the latest state through this ref.
  const stageEvents = useRef({ status: (_status: StageStatus) => {}, closed: () => {} });
  stageEvents.current = {
    closed: leaveStage,
    status: (status) => {
      if (status.type === "hello") {
        // A stage window opened by hand (a second tab in development) joins too.
        if (!stageOpenRef.current) enterStage();
        else if (stageStateRef.current) emitStage("stage-state", stageStateRef.current);
        return;
      }
      if (!stageOpenRef.current) return;
      if (status.type === "embed") {
        handleEmbedStatus(status.status);
        return;
      }
      if (status.type === "ai") {
        setStageAi(status.state);
        return;
      }
      const current = videoRef.current;
      if (!current || status.run !== current.run) return;
      const player = youtubePlayerRef.current;
      const remote = player instanceof RemoteYouTube && player.run === current.run ? player : null;
      switch (status.type) {
        case "ready":
          youtubeReady(new RemoteYouTube(current.run, status.rates ?? [1]));
          break;
        case "ended":
          advance();
          break;
        case "error":
          skipFailed(status.message);
          break;
        case "playing":
          remote?.setPlaying(status.playing);
          setPaused(!status.playing);
          recheckVideoRates(status.playing);
          break;
        case "time":
          remote?.update(status.current, status.duration, status.state, status.rate, status.rates);
          break;

      }
    },
  };

  useEffect(() => {
    const removeStatus = listenStage("stage-status", (status) => stageEvents.current.status(status));
    const removeClosed = listenStage("stage-closed", () => stageEvents.current.closed());
    // A TV window left open while this page was reloaded says hello again.
    if (WEB_MODE) window.__KUMA_STAGE_BUS__?.emit("console-ready", null);
    return () => {
      removeStatus();
      removeClosed();
    };
  }, []);

  const canShiftKey = video ? YOUTUBE_AUDIO_AVAILABLE : !!currentMidi;
  // The singer button: guide melody on MIDI, vocal cut on YouTube.
  const vocalTool: "guide" | "vocals" | null = video
    ? YOUTUBE_AUDIO_AVAILABLE ? "vocals" : null
    : "guide";
  const vocalOff = vocalTool === "vocals" ? vocalCut > 0 : muteGuide;
  function toggleVocal() {
    if (vocalTool === "vocals") setVocalCut((cut) => (cut > 0 ? 0 : lastVocalCut.current));
    else if (vocalTool === "guide") setMuteGuide((value) => !value);
  }
  const shownPitch = video ? videoPitch : currentMidi ? midiPitch(currentMidi.pitch) : 0;
  const videoCanChangeTempo = !!videoRates && videoRates.length > 1;
  const shownTempo = video ? (videoCanChangeTempo ? videoTempo : null) : liveTempo;
  const canSlower = video
    ? videoCanChangeTempo && steppedRate(videoRates ?? [1], videoTempo, -1) !== videoTempo
    : liveTempo !== null && liveTempo > TEMPO_MIN + 1e-9;
  const canFaster = video
    ? videoCanChangeTempo && steppedRate(videoRates ?? [1], videoTempo, 1) !== videoTempo
    : liveTempo !== null && liveTempo < TEMPO_MAX - 1e-9;
  const tempoNote = video
    ? videoRates === null
      ? "รอคลิปโหลดก่อน"
      : videoCanChangeTempo
        ? `YouTube มีให้เลือก ${videoRates.map(tempoLabel).join(" ")} ([ / ])`
        : "คลิปนี้ปรับความเร็วไม่ได้ YouTube ไม่มีความเร็วอื่นให้เลือก"
    : "ปรับความเร็วได้ระหว่างร้อง ([ / ]) เสียงสูงต่ำไม่เปลี่ยน";

  // Shortcuts read the latest state through this ref, so the listener is
  // registered once.
  const shortcuts = useRef<{
    togglePause: () => Promise<void>;
    next: () => void;
    pitch: (delta: number) => void;
    tempo: (direction: 1 | -1) => void;
    toggleFull: () => void;
    toggleStage: () => void;
    toggleVocal: () => void;
  } | null>(null);
  shortcuts.current = {
    togglePause,
    toggleStage,
    toggleVocal,
    next: () => {
      if (!busy && queueRef.current.length > 0) advance();
    },
    pitch: (delta: number) => {
      if (canShiftKey && !busy) requestPlayingPitchChange(shownPitch + delta);
    },
    tempo: (direction: 1 | -1) => {
      if (!busy) requestPlayingTempoStep(direction);
    },
    toggleFull: () => void toggleFull(),
  };
  const toggleFullRef = useRef(toggleFull);
  const toggleSidebarRef = useRef(toggleSidebar);
  toggleSidebarRef.current = toggleSidebar;
  toggleFullRef.current = toggleFull;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const inputType = tag === "INPUT" ? (target as HTMLInputElement).type : "";
      const typing =
        (tag === "INPUT" && !["range", "checkbox", "radio", "button"].includes(inputType)) ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        !!target?.isContentEditable;
      // An open dialog owns the keyboard: no skipping or leaving fullscreen behind it.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === "Escape") {
        if (typing) return;
        if (tvRef.current) setTv(false);
        else void toggleFullRef.current(false);
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      const actions = shortcuts.current;
      if (!actions) return;
      // Console hidden: a Thai letter, a digit, a letter that is not a
      // shortcut, "/" or Enter starts a search on the stage itself.
      if (consoleHiddenRef.current && quickRef.current === null) {
        const char = event.key.length === 1 ? event.key : "";
        const startsSearch =
          /[\u0E00-\u0E7F0-9]/.test(char) || (/^[a-z]$/i.test(char) && !/^[nfmqvt]$/i.test(char));
        if (startsSearch || event.key === "/" || (event.key === "Enter" && tag !== "BUTTON")) {
          event.preventDefault();
          setQuick(startsSearch ? char : "");
          return;
        }
      }
      // By position too, so the brackets work with the Thai layout active.
      const key =
        event.code === "BracketLeft" ? "[" : event.code === "BracketRight" ? "]" : event.code === "KeyV" ? "v" : event.key;
      switch (key) {
        case " ":
          // Space on a focused control presses that control instead.
          if (["BUTTON", "INPUT", "SUMMARY", "A"].includes(tag)) return;
          event.preventDefault();
          void actions.togglePause();
          break;
        case "n":
        case "N":
          actions.next();
          break;
        case "+":
        case "=":
          actions.pitch(1);
          break;
        case "-":
        case "_":
          actions.pitch(-1);
          break;
        case "[":
          actions.tempo(-1);
          break;
        case "]":
          actions.tempo(1);
          break;
        case "f":
        case "F":
          actions.toggleFull();
          break;
        case "m":
        case "M":
          toggleSidebarRef.current();
          break;
        case "q":
        case "Q":
          setTv((open) => !open);
          break;
        case "v":
          actions.toggleVocal();
          break;
        case "t":
        case "T":
          actions.toggleStage();
          break;
        case "/":
          event.preventDefault();
          setSidebar("open");
          setTab("songs");
          window.requestAnimationFrame(() =>
            document.querySelector<HTMLInputElement>(".search-field input")?.focus(),
          );
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const closeQuick = useCallback(() => setQuick(null), []);
  const upNext = queue[0];
  const playingSource: MixerSource | null = video ? "youtube" : playing ? "midi" : null;
  const currentChannels: MixerChannel[] | null = playingSource === "midi"
    ? playing?.channels ?? null
    : null;
  const shownPlaying = useMemo(
    () =>
      playing && liveKey?.generation === playing.generation
        ? { ...playing, key: liveKey.key }
        : playing,
    [playing, liveKey],
  );
  const nowItem: QueueItem | null = video ? video.item : currentMidi;
  const singer = nowItem?.singerName?.trim();
  const mixerActive =
    !isFlat(midiEq) ||
    !isFlat(youtubeEq) ||
    vocalCut > 0 ||
    synthFx.reverb !== 100 ||
    synthFx.chorus !== 100 ||
    synthFx.drumKit !== null ||
    muteGuide ||
    mutedChannels.length > 0;
  const transitionStatus =
    (playing || video) && upNext
      ? preparedNext?.kind === "midi"
        ? transitionMode === "Gapless"
          ? "เตรียมเพลงถัดไปแล้ว · ต่อทันที"
          : "เตรียมเพลงถัดไปแล้ว · เฟดต่อเพลง"
        : upNext.kind === "youtube" || video
          ? "เฟดเปลี่ยนเพลง · YouTube ไม่รับประกันความต่อเนื่อง"
          : transitionMode === "Off"
            ? "ต่อเพลงอัตโนมัติปิดอยู่"
            : "กำลังเตรียมเพลงถัดไป…"
      : null;
  const joinUrl = guestJoinUrl(sync.config);
  consoleHiddenRef.current = !sidebarOpen || full;
  const joinCode = sync.config.joinCode;

  // Tell the TV window what to show whenever it changes (not per frame).
  useEffect(() => {
    if (!stageOpen) return;
    const state: StageState = {
      video: chromeActive ? null : video,
      playing: shownPlaying
        ? {
            title: shownPlaying.title,
            artist: shownPlaying.artist,
            key: shownPlaying.key,
            duration: shownPlaying.duration,
            lines: shownPlaying.lines,
            pitch: shownPlaying.pitch,
            pitch_applied: shownPlaying.pitch_applied,
            generation: shownPlaying.generation,
            startOffset: shownPlaying.start_offset,
          }
        : null,
      playingItem: nowItem,
      paused,
      busy,
      upNext: upNext ?? null,
      queue: queue.slice(0, 3),
      banner,
      joinUrl,
      joinCode,
      volume,
      loudness,
      // With Chrome the worker runs there, started from here.
      aiWanted: aiWanted && !chromeActive,
      queueHeld,
      intro,
    };
    stageStateRef.current = state;
    emitStage("stage-state", state);
  }, [stageOpen, video, shownPlaying, nowItem, paused, busy, queue, banner, joinUrl, joinCode, volume, loudness, aiWanted, chromeActive, queueHeld, intro]);

  // ───── Chrome window for YouTube (Mac) ─────
  useEffect(() => {
    chromeStage.onStateChange = setChromeState;
    localStorage.setItem("youtubeViaChrome", String(chromeWanted));
    if (!chromeWanted) {
      void chromeStage.stop();
      return;
    }
    // Start early so the first clip does not wait; keep it out of sight until one plays.
    chromeStage
      .start()
      .then(() => chromeStage.show(false))
      .catch(() => undefined);
  }, [chromeWanted]);

  // Chrome closed, or its page did not load (no internet for a moment, server
  // restarting): keep trying between clips until it is back.
  const clipShowing = !!video;
  useEffect(() => {
    if (!chromeWanted || chromeState !== "error" || clipShowing) return;
    const timer = window.setTimeout(() => {
      chromeStage
        .start()
        .then(() => chromeStage.show(false))
        .catch(() => undefined);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [chromeWanted, chromeState, clipShowing]);

  useEffect(() => {
    if (chromeActive) {
      setEmbedSink((type, payload) => void chromeStage.call("embed", type, payload).catch(() => undefined));
      return () => setEmbedSink(stageOpenRef.current ? forwardEmbed : null);
    }
    // forwardEmbed only reads refs, so the first one stays valid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chromeActive]);

  // On a TV the Chrome window covers the stage window, so it shows the intro too.
  useEffect(() => {
    if (!chromeActive || chromeState !== "ready") return;
    chromeStage.useTv = stageOpen;
    void chromeStage
      .hasTv()
      .then((tv) => chromeStage.evaluate(introForChrome(tv && intro ? renderToStaticMarkup(<IntroScreen item={intro} />) : "")))
      .catch(() => undefined);
  }, [chromeActive, chromeState, intro, stageOpen]);

  // Have the next clip loaded and waiting while the song before it plays.
  const nextClip = queue[0]?.kind === "youtube" && !queueHeld ? queue[0].videoId : null;
  useEffect(() => {
    if (!chromeActive || chromeState !== "ready") return;
    const timer = window.setTimeout(() => chromeStage.prepare(nextClip), 2500);
    return () => window.clearTimeout(timer);
  }, [chromeActive, chromeState, nextClip, video?.run]);

  // Between clips Chrome waits under the TV stage. With the stage gone, put it away.
  useEffect(() => {
    if (!chromeActive || chromeState !== "ready" || stageOpen || clipShowing) return;
    chromeStage.useTv = false;
    void chromeStage.show(false).catch(() => undefined);
  }, [chromeActive, chromeState, stageOpen, clipShowing]);

  // What the Chrome window shows over the clip: now playing, up next, join QR.
  useEffect(() => {
    if (!chromeActive || chromeState !== "ready") return;
    // Mirrored into the app: the app's own stage already shows these.
    if (chromeStage.mode === "mirror") return;
    const p = theme.palette;
    void chromeStage
      .call("overlay", {
        colors: { stage: p.stage, accent: p.accent, ink: p.ink, cream: p.bg },
        now: video
          ? { title: video.item.title, sub: video.item.singerName ? `ร้องโดย ${video.item.singerName}` : "YouTube" }
          : null,
        next: upNext
          ? { title: upNext.title, sub: upNext.kind === "midi" ? upNext.artist : "YouTube" }
          : null,
        qrSvg: joinUrl ? renderToStaticMarkup(<QRCodeSVG value={joinUrl} size={160} marginSize={1} />) : "",
        joinCode,
      })
      .catch(() => undefined);
  }, [chromeActive, chromeState, video, upNext, joinUrl, joinCode, theme, stageOpen]);

  // The audience has its own screen: this one is all controls, side by side.
  const controlRoom = stageOpen && !full;
  const consoleShown = sidebarOpen || controlRoom;
  // Songs have a column of their own there, so the tabs only choose between the other two.
  const sideTab = controlRoom && tab === "songs" ? "mixer" : tab;

  return (
    <main
      className={`app${full ? " full" : ""}${full && !awake ? " is-asleep" : ""}${consoleShown ? "" : " no-console"}${controlRoom ? " control-room" : ""}`}
    >
      <section className="screen">
        <Stage
          video={video}
          playing={shownPlaying}
          playingItem={nowItem}
          now={now}
          paused={paused}
          busy={busy}
          upNext={upNext}
          queue={queue}
          banner={banner}
          joinUrl={joinUrl}
          joinCode={joinCode}
          queueHeld={queueHeld}
          intro={intro}
          videoElsewhere={stageOpen && !chromeActive}
          chromeYouTube={chromeActive}
          chromeOnTv={stageOpen}
          onYouTubeReady={youtubeReady}
          onYouTubeEnded={advance}
          onYouTubeError={skipFailed}
          onYouTubePlaying={(isPlaying) => {
            setPaused(!isPlaying);
            recheckVideoRates(isPlaying);
          }}
        />

        {quick !== null && !controlRoom && (
          <QuickSearch
            songs={songs}
            initial={quick}
            joinUrl={joinUrl}
            joinCode={joinCode}
            ytKey={ytKey}
            busy={busy}
            playing={!!video || !!currentMidi}
            onReserve={reserve}
            onPlay={(song) => play({ kind: "midi", pitch: 0, ...song })}
            onClose={closeQuick}
          />
        )}
        {quick === null && (!consoleShown || full) && (
          <p className="quick-chip" aria-hidden="true">
            พิมพ์เพื่อค้นเพลง
          </p>
        )}

        {message && (
          <Toast key={toast.id} text={message} />
        )}

        <Transport
          item={nowItem}
          title={shownPlaying?.title ?? video?.item.title ?? null}
          subtitle={
            [shownPlaying?.artist, singer && `ร้องโดย ${singer}`].filter(Boolean).join(" · ") || null
          }
          source={playingSource}
          now={now}
          duration={shownPlaying?.duration ?? null}
          paused={paused}
          busy={busy}
          canNext={queue.length > 0}
          onTogglePause={() => void togglePause()}
          onNext={advance}
          queueHeld={queueHeld}
          onToggleHold={() => toggleHold()}
          onStop={() => void stop()}
          onRestart={restart}
          pitch={canShiftKey ? shownPitch : null}
          keyName={video ? null : shownPlaying?.key ?? null}
          pitchNote={
            video && !YOUTUBE_AUDIO_AVAILABLE
              ? WEB_MODE
                ? "ปรับคีย์คลิปต้องมีส่วนเสริม KUMA Key ใน Chrome นี้"
                : "บน Mac ปรับคีย์ YouTube ไม่ได้"
              : shownPlaying?.pitch_applied === false
                ? "ไฟล์เพลงนี้เสียบางส่วน ปรับคีย์และปิดช่องเสียงไม่ได้"
                : "ปรับคีย์ได้ระหว่างร้อง (+ / −)"
          }
          onPitch={requestPlayingPitchChange}
          tempo={shownTempo}
          bpm={!video && shownPlaying && shownTempo !== null ? shownPlaying.bpm * shownTempo : null}
          tempoNote={tempoNote}
          canSlower={canSlower}
          canFaster={canFaster}
          onTempoStep={requestPlayingTempoStep}

          vocalTool={vocalTool}
          vocalOff={vocalOff}
          onToggleVocal={toggleVocal}
          volume={volume}
          onVolume={setVolume}
          mixerActive={mixerActive}
          onOpenMixer={() => {
            setTab("mixer");
            setSidebar("open");
            if (full) void toggleFull(false);
          }}
          full={full}
          onToggleFull={() => void toggleFull()}
          onOpenTv={() => setTv(true)}
          stageOpen={stageOpen}
          onToggleStage={toggleStage}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={toggleSidebar}
        />
      </section>

      <aside id="console" className="console" inert={!consoleShown || full} aria-label="เมนูด้านข้าง">
        <header className="console-head">
          <span className="brand">
            <b>KUMA</b> Karaoke
          </span>
          <span className="console-chips">
            {controlRoom && (
              <span className="chip chip-ok">
                <Icon name="tv" size={14} /> แสดงบนจอทีวีอยู่
              </span>
            )}
            <span className="chip" title="เพลงในเครื่องที่โหลดแล้ว">
              <Icon name="note" size={14} />{" "}
              {libraryLoading ? "กำลังอ่าน…" : `${songs.length.toLocaleString("th-TH")} เพลง`}
            </span>
            {sync.hasSession &&
              (sync.online ? (
                <span className="chip chip-ok" title="เชื่อมต่อเซิร์ฟเวอร์ขอเพลงแล้ว">
                  รหัส {sync.config.joinCode}
                </span>
              ) : (
                <span className="chip chip-warn" title="คิวในเครื่องเล่นต่อได้ตามปกติ">
                  <Icon name="wifiOff" size={14} /> ออฟไลน์
                </span>
              ))}
          </span>
          <button
            type="button"
            className="tp-icon console-hide"
            aria-label="ซ่อนเมนูด้านข้าง (M)"
            title="ซ่อนเมนูด้านข้าง (M)"
            onClick={toggleSidebar}
          >
            <Icon name="sidebar" size={20} />
          </button>
        </header>

        <QueuePanel queue={queue} updateQueue={updateQueue} transitionStatus={transitionStatus} />

        <nav className="tabs" role="tablist" aria-label="แผงควบคุม">
          {(
            [
              ["songs", "search", "เพลง"],
              ["mixer", "sliders", "เสียง"],
              ["settings", "settings", "ตั้งค่า"],
            ] as const
          ).filter(([id]) => !controlRoom || id !== "songs").map(([id, icon, text]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={sideTab === id}
              className={sideTab === id ? "active" : ""}
              onClick={() => setTab(id)}
            >
              <Icon name={icon} size={18} />
              {text}
              {id === "mixer" && mixerActive && <span className="tab-dot" aria-label="มีการปรับเสียงอยู่" />}
            </button>
          ))}
        </nav>

        <SongSearch
          tab={tab === "songs" || controlRoom ? "songs" : "settings"}
          songs={songs}
          libraryLoading={libraryLoading}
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
          hidden={sideTab !== "mixer"}
          youtubeAudioAvailable={YOUTUBE_AUDIO_AVAILABLE}
          playingSource={playingSource}
          midiEq={midiEq}
          youtubeEq={youtubeEq}
          eqBypass={eqBypass}
          onEqBypassChange={setEqBypass}
          onEqChange={onEqChange}
          vocalCut={vocalCut}
          onVocalCutChange={setVocalCut}
          vocalAi={vocalAi}
          aiState={clipAiState}
          onVocalAiChange={setVocalAi}
          channels={currentChannels}
          mutedChannels={mutedChannels}
          muteGuide={muteGuide}
          onMuteChange={setMutedChannels}
          onMuteGuideChange={setMuteGuide}
          loudness={loudness}
          onLoudnessChange={setLoudness}
          synthFx={synthFx}
          drumKits={drumKits}
          onSynthFxChange={setSynthFx}
        />

        <SettingsPanel
          chrome={
            CHROME_STAGE_USEFUL
              ? { wanted: chromeWanted, setWanted: setChromeWanted, state: chromeState, error: chromeStage.error }
              : undefined
          }
          web={
            WEB_MODE
              ? {
                  note: !keyExtension
                    ? "ส่วนเสริม KUMA Key: จะรู้เมื่อเปิดคลิปแรก"
                    : atLeast(keyExtension.version, KEY_AI_VERSION)
                      ? `ส่วนเสริม KUMA Key ${keyExtension.version} พร้อม`
                      : `ส่วนเสริม KUMA Key ${keyExtension.version}: ปรับคีย์ได้ ตัดเสียงร้องด้วย AI ต้องใช้ ${KEY_AI_VERSION}`,
                }
              : {
                  note: "คลิป YouTube เล่นได้จนจบและปรับคีย์ได้ใน Chrome ของคุณ ใช้คู่กับส่วนเสริม KUMA Key",
                  open: () =>
                    void invoke("set_web_mode", { on: true, storage: JSON.stringify({ ...localStorage }) }).catch((error) =>
                      setMessage(`เปิดใน Chrome ไม่ได้: ${error}`),
                    ),
                }
          }
          hidden={sideTab !== "settings"}
          root={root}
          setRoot={setRoot}
          soundfont={soundfont}
          setSoundfont={setSoundfont}
          soundfontChoices={soundfontChoices}
          onPickSoundfont={(path) => {
            setSoundfont(path);
            setMessage("กำลังเตรียม SoundFont...");
            void invoke("prepare_soundfont", { soundfont: path })
              .then(() => setMessage("เปลี่ยนชุดเสียงแล้ว เพลงถัดไปจะใช้ชุดนี้"))
              .catch((error) => setMessage(`โหลด SoundFont ไม่ได้: ${error}`));
          }}
          songCount={songs.length}
          libraryLoading={libraryLoading}
          onLoad={() => void load()}
          ytKey={ytKey}
          setYtKey={setYtKey}
          transitionMode={transitionMode}
          setTransitionMode={setTransitionMode}
          crossfadeSeconds={crossfadeSeconds}
          setCrossfadeSeconds={setCrossfadeSeconds}
          banner={banner}
          setBanner={setBanner}
          sync={sync}
        />
      </aside>

      {tv && <TvOverlay onClose={() => setTv(false)} />}
    </main>
  );
}

/** Problems stay up longer than plain notices; "กำลัง…" stays until replaced. */
function Toast({ text }: { text: string }) {
  const [visible, setVisible] = useState(true);
  const problem = /ไม่ได้|ไม่สำเร็จ|ผิดพลาด|ปัญหา|เสีย/.test(text);
  useEffect(() => {
    if (/^กำลัง/.test(text)) return;
    const timer = window.setTimeout(() => setVisible(false), problem ? 10_000 : 4_000);
    return () => window.clearTimeout(timer);
  }, [text, problem]);
  if (!visible) return null;
  return (
    <div className={`toast${problem ? " toast-warn" : ""}`} role="status">
      {text}
      <button type="button" aria-label="ปิดข้อความ" onClick={() => setVisible(false)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

export default App;
