import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { YOUTUBE_AUDIO_AVAILABLE, YouTubeScreen, type YouTubeController } from "../youtube";
import { label, type QueueItem } from "../useQueue";
import { TvOverlay } from "./TvOverlay";

export type Line = { segments: { text: string; start: number }[]; end: number };
export type NowPlaying = {
  title: string;
  artist: string;
  key: string;
  duration: number;
  lines: Line[];
  pitch: number;
  pitch_applied: boolean;
};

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

function MixerIndicator(props: { active: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={`mixer-indicator ${props.active ? "active" : ""}`}
      title={props.active ? "มีการปรับเสียงอยู่" : "เปิดแผงปรับเสียง"}
      onClick={props.onOpen}
    >
      🎚 เสียง{props.active && <span aria-hidden="true">•</span>}
    </button>
  );
}

function PitchControl(props: {
  pitch: number;
  disabled: boolean;
  onChange: (pitch: number) => void;
  children?: React.ReactNode;
}) {
  const { pitch, disabled, onChange, children } = props;
  return (
    <div className="pitch-control">
      <span>คีย์</span>
      <button
        type="button"
        aria-label="ลดคีย์เพลงที่กำลังเล่น"
        disabled={disabled || pitch <= -6}
        onClick={() => onChange(pitch - 1)}
      >
        -
      </button>
      <b>{pitch > 0 ? `+${pitch}` : pitch}</b>
      <button
        type="button"
        aria-label="เพิ่มคีย์เพลงที่กำลังเล่น"
        disabled={disabled || pitch >= 6}
        onClick={() => onChange(pitch + 1)}
      >
        +
      </button>
      {children}
    </div>
  );
}

export function NowPlayingView(props: {
  video: { videoId: string; run: number; rampOnReady: boolean } | null;
  playing: NowPlaying | null;
  now: number;
  upNext: QueueItem | undefined;
  busy: boolean;
  queueLength: number;
  message: string;
  full: boolean;
  setFull: (value: boolean) => void;
  next: () => void;
  stop: () => void;
  skipFailed: (message: string) => void;
  playingPitch: number | null;
  onPlayingPitchChange: (pitch: number) => void;
  transitionStatus: string | null;
  onYouTubeReady: (player: YouTubeController) => void;
  mixerActive: boolean;
  onOpenMixer: () => void;
}) {
  const {
    video,
    playing,
    now,
    upNext,
    busy,
    queueLength,
    message,
    full,
    setFull,
    next,
    stop,
    skipFailed,
    playingPitch,
    onPlayingPitchChange,
    transitionStatus,
    onYouTubeReady,
    mixerActive,
    onOpenMixer,
  } = props;

  async function toggleFull(value: boolean) {
    setFull(value);
    try {
      await getCurrentWindow().setFullscreen(value);
    } catch {
      // Outside the desktop app only the layout changes.
    }
  }

  // TV/QR overlay is separate from the fullscreen toggle: "Q" only opens and
  // closes the overlay, while Escape keeps its existing fullscreen behaviour.
  const [tv, setTv] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (!typing && (event.key === "q" || event.key === "Q")) {
        setTv((value) => !value);
        return;
      }
      if (event.key === "Escape") toggleFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Two lyric rows that alternate, as on a karaoke screen.
  const lines = playing?.lines.filter((line) => line.segments.length > 0) ?? [];
  let current = 0;
  while (current + 1 < lines.length && now >= lines[current].end) current += 1;
  const top = current % 2 === 0 ? lines[current] : lines[current + 1];
  const bottom = current % 2 === 0 ? lines[current + 1] : lines[current];

  const clock = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const progress = playing
    ? Math.min(100, (now / Math.max(playing.duration, 1)) * 100)
    : 0;

  return (
    <>
      <section className="stage">
        {video ? (
          <>
            <YouTubeScreen
              key={video.run}
              videoId={video.videoId}
              rampOnReady={video.rampOnReady}
              onReady={onYouTubeReady}
              onEnded={next}
              onError={skipFailed}
            />
            {playingPitch !== null && (
              <PitchControl pitch={playingPitch} disabled={busy} onChange={onPlayingPitchChange} />
            )}
            {!YOUTUBE_AUDIO_AVAILABLE && (
              <small className="pitch-note">บน Mac ปรับคีย์ YouTube ไม่ได้</small>
            )}
          </>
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
            {playingPitch !== null && (
              <PitchControl pitch={playingPitch} disabled={busy} onChange={onPlayingPitchChange}>
                {playing.pitch_applied === false && (
                  <small className="pitch-note">
                    ไฟล์เพลงนี้เสียบางส่วน ปรับคีย์และปิดช่องเสียงไม่ได้
                  </small>
                )}
              </PitchControl>
            )}
          </>
        ) : (
          <div className="idle">
            <div className="logo">
              KUMA <span>KARAOKE</span>
            </div>
            <p>เลือกเพลงจากด้านขวาได้เลย</p>
          </div>
        )}
        {(playing || video) && transitionStatus && (
          <p className="transition-chip badge">{transitionStatus}</p>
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
          disabled={busy || queueLength === 0}
        >
          ⏭ เพลงถัดไป
        </button>
        <span className="time">
          {playing ? `${clock(now)} / ${clock(playing.duration)}` : ""}
        </span>
        <p role="status">{message}</p>
        <MixerIndicator active={mixerActive} onOpen={onOpenMixer} />
        <button type="button" onClick={() => toggleFull(!full)}>
          {full ? "ออกจากเต็มจอ (Esc)" : "⛶ เต็มจอ"}
        </button>
      </footer>

      {tv && <TvOverlay onClose={() => setTv(false)} />}
    </>
  );
}
