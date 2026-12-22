// The TV window (`?view=stage`): only the stage, no controls. The host
// console sends what to show over `stage-state` and drives the YouTube clip
// over `stage-command`; this window reads `position` itself so the lyrics
// stay smooth. docs/PLAN-gaps.md G1.
import { useTheme } from "../theme";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Stage } from "../components/Stage";
import {
  onEmbedStatus,
  sendEmbedCommand,
  setYouTubeLevel,
  setYouTubeLoudness,
  type EmbedCommandType,
  type YouTubeController,
} from "../youtube";
import { connectAi, setAiAmount, startAi, watchAi, type AiState } from "../aiVocal";
import { emitStage, listenStage, type StageState } from "./bus";
import "../App.css";

type Position = { generation: number; seconds: number; finished: boolean } | null;

export function StageWindow() {
  useTheme();
  const [state, setState] = useState<StageState | null>(null);
  const [now, setNow] = useState(0);
  const [aiState, setAiState] = useState<AiState>("off");
  const [cursorHidden, setCursorHidden] = useState(false);
  const player = useRef<YouTubeController | null>(null);
  const run = useRef<number | null>(null);
  run.current = state?.video?.run ?? null;

  useEffect(() => {
    document.title = "KUMA Karaoke — จอทีวี";
    const removeState = listenStage("stage-state", (next) => {
      // Only the levels a new clip starts at; the console sends any change
      // to a playing clip as a `volume` command already trimmed.
      setYouTubeLevel(null, next.volume);
      setYouTubeLoudness(null, next.loudness);
      setState(next);
    });
    const removeCommand = listenStage("stage-command", (command) => {
      const target = player.current;
      if (!target || command.run !== run.current) return;
      switch (command.type) {
        case "play":
          target.playVideo();
          break;
        case "pause":
          target.pauseVideo();
          break;
        case "seek":
          target.seekTo(command.seconds, true);
          break;
        case "volume":
          target.setVolume(command.value);
          break;
        case "rate":
          target.setPlaybackRate(command.rate);
          break;
        case "embed":
          if (command.command === "vocals" && typeof command.payload.amount === "number") {
            setAiAmount(command.payload.amount);
          }
          sendEmbedCommand(target, command.command as EmbedCommandType, command.payload);
          break;
      }
    });
    const removeEmbed = onEmbedStatus((status) => emitStage("stage-status", { type: "embed", status }));
    watchAi(setAiState);
    // Ask the console for the current state; it may have started first.
    emitStage("stage-status", { type: "hello" });
    return () => {
      removeState();
      removeCommand();
      removeEmbed();
    };
  }, []);

  // The vocal-removal worker runs in the window that holds the clip.
  useEffect(() => {
    if (state?.aiWanted) startAi();
  }, [state?.aiWanted]);

  useEffect(() => {
    emitStage("stage-status", { type: "ai", state: aiState });
    if (aiState === "ready" && player.current) connectAi();
  }, [aiState]);

  // Lyrics clock, read here rather than sent, so it does not lag.
  const generation = state?.playing?.generation ?? null;
  const startOffset = state?.playing?.startOffset ?? 0;
  useEffect(() => {
    if (generation === null) return;
    let done = false;
    let waiting = false;
    const timer = window.setInterval(async () => {
      if (waiting || done) return;
      waiting = true;
      try {
        const position = await invoke<Position>("position");
        if (!done && position && position.generation === generation && position.seconds >= 0) {
          setNow(position.seconds + startOffset);
        }
      } catch {
        // The console reports playback problems; the stage just holds still.
      } finally {
        waiting = false;
      }
    }, 40);
    return () => {
      done = true;
      window.clearInterval(timer);
    };
  }, [generation, startOffset]);

  // The console's clip clock for crossfades and moving the clip back.
  const videoRun = state?.video?.run ?? null;
  useEffect(() => {
    if (videoRun === null) return;
    const timer = window.setInterval(() => {
      const target = player.current;
      if (!target || run.current !== videoRun) return;
      emitStage("stage-status", {
        type: "time",
        run: videoRun,
        current: target.getCurrentTime(),
        duration: target.getDuration(),
        state: target.getPlayerState(),
        rate: target.getPlaybackRate(),
        rates: target.getAvailablePlaybackRates(),
      });
    }, 250);
    return () => {
      window.clearInterval(timer);
      player.current = null;
    };
  }, [videoRun]);

  // F toggles fullscreen, for when the window opened on the laptop and was
  // dragged to the TV by hand. The cursor hides after a moment.
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setCursorHidden(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setCursorHidden(true), 2500);
    };
    const onKey = async (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "f" && event.key !== "F" && event.key !== "Escape") return;
      try {
        const current = getCurrentWindow();
        // Laid over the whole TV already (cover_screen in lib.rs).
        if (!(await current.isDecorated())) return;
        const full = await current.isFullscreen();
        if (event.key === "Escape" ? full : true) await current.setFullscreen(!full);
      } catch {
        // Outside the desktop app there is no window to resize.
      }
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const video = state?.video ?? null;
  return (
    <main className={`stage-window full${cursorHidden ? " is-idle-cursor" : ""}`}>
      <Stage
        video={video}
        playing={state?.playing ?? null}
        playingItem={state?.playingItem ?? null}
        now={now}
        paused={state?.paused ?? false}
        busy={state?.busy ?? false}
        queueHeld={state?.queueHeld ?? false}
        intro={state?.intro ?? null}
        upNext={state?.upNext ?? undefined}
        queue={state?.queue ?? []}
        banner={state?.banner ?? ""}
        joinUrl={state?.joinUrl ?? ""}
        joinCode={state?.joinCode ?? ""}
        onYouTubeReady={(target) => {
          if (!video) return;
          player.current = target;
          connectAi();
          emitStage("stage-status", {
            type: "ready",
            run: video.run,
            rates: target.getAvailablePlaybackRates(),
          });

        }}
        onYouTubeEnded={() => {
          if (video) emitStage("stage-status", { type: "ended", run: video.run });
        }}
        onYouTubeError={(message) => {
          if (video) emitStage("stage-status", { type: "error", run: video.run, message });
        }}
        onYouTubePlaying={(playing) => {
          if (video) emitStage("stage-status", { type: "playing", run: video.run, playing });
        }}
      />
    </main>
  );
}
