import { useEffect, useRef, useState } from "react";
import { chromeStage, ChromeYouTube } from "../chromeStage";
import { effectiveLevel, rampYouTubeVolume, YouTubeScreen, type YouTubeController } from "../youtube";
import { Icon } from "./Icon";

type Props = {
  videoId: string;
  title: string;
  onEnded: () => void;
  onError: (message: string) => void;
  rampOnReady?: boolean;
  startSeconds?: number;
  startPaused?: boolean;
  /** The TV stage is open: the clip goes there instead of into this window. */
  onTv?: boolean;
  onReady?: (player: YouTubeController) => void;
  onPlayingChange?: (playing: boolean) => void;
};

let generation = 0;

/**
 * Plays the clip in the Chrome window (chromeStage.ts) and shows a note in
 * its place here. Falls back to the built-in player if Chrome cannot start.
 */
export function ChromeYouTubeScreen(props: Props) {
  const handlers = useRef(props);
  handlers.current = props;
  const [failed, setFailed] = useState(false);
  const [mirrored, setMirrored] = useState(chromeStage.mode === "mirror");
  const canvas = useRef<HTMLCanvasElement>(null);

  // Mirror frames are painted straight onto the canvas, outside React. Each is
  // decoded before it is drawn, and one that decodes late is dropped, so the
  // picture never blanks or steps back.
  useEffect(() => {
    let latest = 0;
    let drawn = 0;
    const remove = chromeStage.onFrame((jpeg) => {
      const order = ++latest;
      void createImageBitmap(jpeg)
        .then((image) => {
          const target = canvas.current;
          if (target && order > drawn) {
            drawn = order;
            if (target.width !== image.width || target.height !== image.height) {
              target.width = image.width;
              target.height = image.height;
            }
            target.getContext("2d")?.drawImage(image, 0, 0);
          }
          image.close();
        })
        .catch(() => undefined);
    });
    return () => {
      latest = Infinity;
      drawn = Infinity;
      remove();
    };
  }, []);

  useEffect(
    () =>
      chromeStage.onMode((mode) => {
        setMirrored(mode === "mirror");
        // Mirrored into this window: the app draws its own overlays, so clear the page's.
        if (mode === "mirror") void chromeStage.call("overlay", {}).catch(() => undefined);
      }),
    [],
  );

  // Again when the TV stage opens or closes, to move the clip there or back.
  // At once, while the clip still loads: the singer's intro covers the wait.
  useEffect(() => {
    let gone = false;
    void chromeStage
      .start()
      .then(() => {
        if (gone) return undefined;
        chromeStage.useTv = !!props.onTv;
        return chromeStage.show(true);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [props.onTv]);

  useEffect(() => {
    if (failed) return;
    const mine = ++generation;
    const player = new ChromeYouTube();
    let started = false;
    let played = false;
    let rescues = 0;
    let waiting = 0;

    const load = (at: number) =>
      chromeStage.call("load", props.videoId, at, !!props.startPaused && !played, props.rampOnReady && rescues === 0 ? 0 : effectiveLevel());

    /**
     * Chrome's player gave up (error 5, usually its sound output) or never
     * began. Load the clip again where it was, the second time in a fresh
     * Chrome, before calling it unplayable. Key, EQ and vocal cut come back
     * with onReady.
     */
    const rescue = (): boolean => {
      if (rescues >= 2) return false;
      rescues += 1;
      const at = player.getCurrentTime();
      started = false;
      waiting = 0;
      void (async () => {
        if (rescues === 2) {
          await chromeStage.stop();
          await chromeStage.start();
          await chromeStage.show(true);
        }
        if (mine === generation) await load(at);
      })().catch(() => undefined);
      return true;
    };
    const watch = window.setInterval(() => {
      if (mine !== generation || played || props.startPaused) return;
      // Buffering means it is coming, only slowly; a pause is the host's.
      waiting = [2, 3].includes(player.getPlayerState()) ? 0 : waiting + 1;
      if (waiting === 4) player.playVideo();
      if (waiting >= 9) rescue();
    }, 1000);
    const unsubscribe = chromeStage.subscribe((event) => {
      if (mine !== generation) return;
      player.update(event);
      if (event.type === "ready" && !started) {
        started = true;
        handlers.current.onReady?.(player);
        if (handlers.current.rampOnReady) void rampYouTubeVolume(player, 0, 100).catch(() => undefined);
      } else if (event.type === "state") {
        if (event.state === 1) {
          played = true;
          handlers.current.onPlayingChange?.(true);
        }
        if (event.state === 2) handlers.current.onPlayingChange?.(false);
      } else if (event.type === "ended") {
        handlers.current.onEnded();
      } else if (event.type === "error") {
        if (event.code === 5 && rescue()) return;
        handlers.current.onError(
          [101, 150].includes(event.code)
            ? "เจ้าของคลิปไม่อนุญาตให้เล่นนอก YouTube เลือกคลิปอื่น"
            : event.code === -1
              ? "ต่อ YouTube ไม่ได้ ตรวจอินเทอร์เน็ต"
              : `YouTube เล่นคลิปนี้ไม่ได้ (รหัส ${event.code})`,
        );
      } else if (event.type === "embed") {
        // Hand the embed's status to the same listener the built-in player uses.
        window.postMessage(event.status, "*");
      }
    });
    chromeStage
      .start()
      .then(() => load(props.startSeconds ?? 0))
      .catch(() => {
        if (mine === generation) setFailed(true);
      });
    return () => {
      window.clearInterval(watch);
      unsubscribe();
      // Put Chrome away unless another clip starts right after this one.
      window.setTimeout(() => {
        if (mine !== generation) return;
        void chromeStage.call("stop").catch(() => undefined);
        void chromeStage.show(false).catch(() => undefined);
      }, 400);
    };
    // A new clip is a new mount (keyed by run); the start point only matters then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.videoId, failed]);

  if (failed) {
    const { title: _title, ...rest } = props;
    return <YouTubeScreen {...rest} />;
  }
  if (mirrored) {
    return (
      <div className="video chrome-mirror">
        <canvas ref={canvas} />
      </div>
    );
  }
  return (
    <div className="video-elsewhere" role="status">
      <strong>{props.title}</strong>
      <span>
        <Icon name="tv" size={20} /> {props.onTv ? "คลิปเล่นอยู่บนจอทีวี (ปรับคีย์ EQ ตัดเสียงร้องได้)" : "กำลังเปิดคลิป…"}
      </span>
    </div>
  );
}
