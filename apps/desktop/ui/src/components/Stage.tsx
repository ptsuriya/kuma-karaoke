import type { Avatar } from "../avatars";
import { AvatarBadge } from "./AvatarBadge";
import { IntroScreen } from "./IntroScreen";
import { useTheme } from "../theme";
import { useEffect, type CSSProperties } from "react";
import { QRCodeSVG } from "qrcode.react";
import { prepareClip, YouTubeScreen, type YouTubeController } from "../youtube";
import type { QueueItem } from "../useQueue";
import { CoverArt, coverFor } from "./CoverArt";
import { ChromeYouTubeScreen } from "./ChromeYouTubeScreen";
import { Icon } from "./Icon";
import { Lyrics, lyricState, type Line } from "./Lyrics";

export type { Line } from "./Lyrics";
export type NowPlaying = {
  title: string;
  artist: string;
  key: string;
  duration: number;
  lines: Line[];
  pitch: number;
  pitch_applied: boolean;
};

export type StageVideo = {
  videoId: string;
  run: number;
  rampOnReady: boolean;
  item: QueueItem;
  /** Where to resume when the clip moves between windows. */
  startAt?: number;
  startPaused?: boolean;
};

function itemTitle(item: QueueItem) {
  return item.title;
}

function itemSubtitle(item: QueueItem) {
  return item.kind === "midi" ? item.artist : "YouTube";
}

function Singer({ name, avatar }: { name?: string; avatar?: Avatar }) {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return (
    <span className="singer-chip">
      {avatar ? <AvatarBadge avatar={avatar} name={trimmed} size={26} /> : <Icon name="mic" size={16} />}
      {trimmed}
    </span>
  );
}

function UpNext({ item }: { item: QueueItem }) {
  return (
    <aside className="stage-upnext" aria-label="เพลงต่อไป">
      <span className="stage-upnext-label">ต่อไป</span>
      <CoverArt source={coverFor(item)} size={40} />
      <span className="stage-upnext-text">
        <strong>{itemTitle(item)}</strong>
        <small>
          {itemSubtitle(item)}
          {item.singerName?.trim() && ` · ${item.singerName.trim()}`}
        </small>
      </span>
    </aside>
  );
}

/** A small join QR in the corner while a song plays, so guests can still scan. */
function JoinChip({ joinUrl, joinCode }: { joinUrl: string; joinCode: string }) {
  return (
    <aside className="stage-join" aria-label="สแกนเพื่อขอเพลง">
      <div className="stage-join-qr">
        <QRCodeSVG value={joinUrl} size={120} marginSize={1} />
      </div>
      <span className="stage-join-text">
        <small>สแกนขอเพลง</small>
        {joinCode && <b>{joinCode}</b>}
      </span>
    </aside>
  );
}

// Rising behind the idle screen; the theme's glyphs, spread by index.
const NOTE_COUNT = 8;

function IdleScreen(props: {
  banner: string;
  joinUrl: string;
  joinCode: string;
  queue: QueueItem[];
  loading: boolean;
  held: boolean;
}) {
  const { banner, joinUrl, joinCode, queue, loading, held } = props;
  const theme = useTheme();
  return (
    <div className={`idle${joinUrl ? " has-join" : ""}`}>
      {theme.snow && (
        <div className="snow" aria-hidden="true">
          {Array.from({ length: 36 }, (_, index) => (
            <i
              key={index}
              style={
                {
                  left: `${(index * 29 + 3) % 100}%`,
                  animationDuration: `${9 + (index % 7) * 1.6}s`,
                  animationDelay: `${(-index * 0.83).toFixed(2)}s`,
                  opacity: 0.35 + (index % 5) * 0.12,
                  transform: `scale(${0.6 + (index % 4) * 0.3})`,
                  "--drift": `${((index % 5) - 2) * 2}cqw`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
      <div className="sparkles" aria-hidden="true">
        {Array.from({ length: 14 }, (_, index) => (
          <i
            key={index}
            style={{
              left: `${(index * 37 + 11) % 100}%`,
              top: `${(index * 53 + 7) % 100}%`,
              animationDelay: `${((index * 0.73) % 5).toFixed(2)}s`,
            }}
          />
        ))}
      </div>
      <div className="notes" aria-hidden="true">
        {Array.from({ length: NOTE_COUNT }, (_, index) => theme.decor[index % theme.decor.length]).map((note, index) => (
          <i
            key={index}
            style={{
              left: `${(index * 23 + 6) % 94}%`,
              animationDelay: `${(-index * 2.3).toFixed(1)}s`,
              animationDuration: `${14 + (index % 4) * 3}s`,
              fontSize: `${1.6 + (index % 3) * 0.7}cqmin`,
            }}
          >
            {note}
          </i>
        ))}
      </div>
      <div className="idle-hero">
        {theme.logo && <img className="logo-image" src={theme.logo} alt="" />}
        <div className="logo" role="img" aria-label="KUMA Karaoke">
          <span className="logo-mark" aria-hidden="true">
            {[..."KUMA"].map((letter, index) => (
              <span key={index} style={{ "--i": index } as CSSProperties}>
                {letter}
              </span>
            ))}
          </span>
          <span className="logo-sub" aria-hidden="true">KARAOKE</span>
        </div>
        {banner.trim() && <p className="idle-banner">{banner.trim()}</p>}
        {held && (
          <p className="idle-held" role="status">
            พักคิวสักครู่{queue.length > 0 ? ` · มี ${queue.length} เพลงรออยู่` : ""}
          </p>
        )}
        {loading ? (
          <p className="idle-hint">
            <span className="spinner" aria-hidden="true" /> กำลังเตรียมเพลง…
          </p>
        ) : queue.length > 0 ? (
          <div className="idle-queue">
            <h2>เพลงถัดไป</h2>
            <ol>
              {queue.slice(0, 3).map((item, index) => (
                <li key={`${item.requestId ?? item.title}-${index}`}>
                  <b>{index + 1}</b>
                  <CoverArt source={coverFor(item)} size={44} />
                  <span>
                    <strong>{itemTitle(item)}</strong>
                    <small>
                      {itemSubtitle(item)}
                      {item.singerName?.trim() && ` · ${item.singerName.trim()}`}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="idle-hint">พร้อมร้องแล้ว เลือกเพลงได้เลย</p>
        )}
      </div>
      {joinUrl && (
        <div className="idle-join">
          <p className="idle-join-title">สแกนเพื่อขอเพลง</p>
          <div className="idle-qr">
            <QRCodeSVG value={joinUrl} size={240} marginSize={1} />
          </div>
          {joinCode && (
            <p className="idle-join-code">
              รหัส <b>{joinCode}</b>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * What the audience sees. Nothing here is a control: every button lives in
 * the transport bar or the side console, so nothing covers the lyrics.
 */
export function Stage(props: {
  video: StageVideo | null;
  playing: NowPlaying | null;
  playingItem: QueueItem | null;
  now: number;
  paused: boolean;
  busy: boolean;
  upNext: QueueItem | undefined;
  queue: QueueItem[];
  banner: string;
  joinUrl: string;
  joinCode: string;
  /** The clip plays in the TV window: show its cover here instead. */
  videoElsewhere?: boolean;
  /** Clips play in the Chrome window (chromeStage.ts) instead of here. */
  chromeYouTube?: boolean;
  /** The TV stage is open: Chrome plays there. */
  chromeOnTv?: boolean;
  /** The queue is held: say so on the idle screen. */
  queueHeld?: boolean;
  /** Between songs: the next singer's introduction covers the stage. */
  intro?: QueueItem | null;
  onYouTubeReady: (player: YouTubeController) => void;
  onYouTubeEnded: () => void;
  onYouTubeError: (message: string) => void;
  onYouTubePlaying: (playing: boolean) => void;
}) {
  const { video, playing, playingItem, now, paused, busy, upNext } = props;
  // Load the next clip in the window that will show it. The wait lets the song
  // that just began load first, and the clip now taking its turn reach the stage.
  const nextClip = upNext?.kind === "youtube" && !props.queueHeld && !props.videoElsewhere ? upNext.videoId : null;
  const onStage = !!video || !!playing;
  useEffect(() => {
    const timer = window.setTimeout(() => prepareClip(nextClip), 2500);
    return () => window.clearTimeout(timer);
  }, [nextClip, video?.run, onStage]);
  const lines = playing?.lines.filter((line) => line.segments.length > 0) ?? [];
  const state = playing ? lyricState(lines, now) : null;
  const progress = playing ? Math.min(100, (now / Math.max(playing.duration, 1)) * 100) : 0;

  return (
    <section className={`stage${video ? " is-video" : ""}${playing ? " is-midi" : ""}`}>
      <div className="stage-bg" aria-hidden="true">
        <i className="blob blob-a" />
        <i className="blob blob-b" />
        <i className="blob blob-c" />
      </div>

      {/* Over whatever plays, which goes on loading and playing underneath. */}
      {props.intro && <IntroScreen key={props.intro.requestId ?? props.intro.title} item={props.intro} />}
      {video && props.videoElsewhere ? (
        <div className="video-elsewhere" role="status">
          <CoverArt source={coverFor(video.item)} size={120} />
          <strong>{video.item.title}</strong>
          <span>
            <Icon name="tv" size={20} /> วิดีโอเล่นอยู่บนจอทีวี
          </span>
        </div>
      ) : video && props.chromeYouTube ? (
        <ChromeYouTubeScreen
          key={video.run}
          onTv={props.chromeOnTv}
          videoId={video.videoId}
          title={video.item.title}
          rampOnReady={video.rampOnReady}
          startSeconds={video.startAt}
          startPaused={video.startPaused}
          onReady={props.onYouTubeReady}
          onEnded={props.onYouTubeEnded}
          onError={props.onYouTubeError}
          onPlayingChange={props.onYouTubePlaying}
        />
      ) : video ? (
        <YouTubeScreen
          key={video.run}
          videoId={video.videoId}
          rampOnReady={video.rampOnReady}
          startSeconds={video.startAt}
          startPaused={video.startPaused}
          onReady={props.onYouTubeReady}
          onEnded={props.onYouTubeEnded}
          onError={props.onYouTubeError}
          onPlayingChange={props.onYouTubePlaying}
        />
      ) : playing && state ? (
        <>
          <header className={`np-card${state.intro ? " is-hidden" : ""}`}>
            {playingItem && <CoverArt source={coverFor(playingItem)} size={56} />}
            <span className="np-text">
              <strong>{playing.title}</strong>
              <small className="np-meta">
                <span>{playing.artist}</span>
                <span className="np-key">คีย์ {playing.key}</span>
              </small>
            </span>
            <Singer name={playingItem?.singerName} avatar={playingItem?.avatar} />
          </header>

          <div className={`title-intro${state.intro ? " is-shown" : ""}`} aria-hidden={!state.intro}>
            <p className="title-intro-kicker">
              <Icon name="note" size={22} /> กำลังจะเริ่ม
            </p>
            <h1>{playing.title}</h1>
            <p className="title-intro-meta">
              {playing.artist}
              <span className="dot" aria-hidden="true">•</span>
              คีย์ {playing.key}
            </p>
            <Singer name={playingItem?.singerName} avatar={playingItem?.avatar} />
          </div>

          <Lyrics lines={lines} now={now} />
          {paused && (
            <div className="paused-badge" role="status">
              <Icon name="pause" size={28} /> พักเพลง
            </div>
          )}
          <div className="stage-progress" aria-hidden="true">
            <div style={{ width: `${progress}%` }} />
          </div>
        </>
      ) : (
        <IdleScreen
          banner={props.banner}
          joinUrl={props.joinUrl}
          joinCode={props.joinCode}
          queue={props.queue}
          loading={busy}
          held={!!props.queueHeld}
        />
      )}

      {!props.intro && (playing || video) && (upNext || props.joinUrl) && (
        <div className="stage-corner">
          {props.joinUrl && <JoinChip joinUrl={props.joinUrl} joinCode={props.joinCode} />}
          {upNext && <UpNext item={upNext} />}
        </div>
      )}
    </section>
  );
}
