import { useRef, type CSSProperties } from "react";
import { tempoLabel, type QueueItem } from "../useQueue";
import { CoverArt, coverFor } from "./CoverArt";
import { Icon } from "./Icon";

const clock = (seconds: number) => {
  const safe = Math.max(0, seconds);
  return `${Math.floor(safe / 60)}:${String(Math.floor(safe % 60)).padStart(2, "0")}`;
};

function KeyControl(props: {
  pitch: number | null;
  keyName: string | null;
  disabled: boolean;
  note?: string;
  onChange: (pitch: number) => void;
}) {
  const { pitch, keyName, disabled, note, onChange } = props;
  const value = pitch ?? 0;
  const off = disabled || pitch === null;
  return (
    <div className={`tp-key${off ? " is-off" : ""}`} role="group" aria-label="คีย์เพลงที่กำลังเล่น" title={note}>
      <span className="tp-key-label">คีย์</span>
      <button
        type="button"
        className="tp-key-step"
        aria-label="ลดคีย์เพลงที่กำลังเล่น"
        disabled={off || value <= -6}
        onClick={() => onChange(value - 1)}
      >
        <Icon name="minus" size={22} />
      </button>
      <span className="tp-key-value" aria-live="polite">
        <b>{pitch === null ? "–" : value > 0 ? `+${value}` : value}</b>
        {off && note ? <small className="tp-off-note">{note}</small> : keyName && <small>{keyName}</small>}
      </span>
      <button
        type="button"
        className="tp-key-step"
        aria-label="เพิ่มคีย์เพลงที่กำลังเล่น"
        disabled={off || value >= 6}
        onClick={() => onChange(value + 1)}
      >
        <Icon name="plus" size={22} />
      </button>
    </div>
  );
}

function TempoControl(props: {
  /** Speed in effect, or null when nothing can change speed. */
  tempo: number | null;
  /** Beats per minute after the change, when the song has a tempo map. */
  bpm: number | null;
  disabled: boolean;
  canSlower: boolean;
  canFaster: boolean;
  note?: string;
  onStep: (direction: 1 | -1) => void;
}) {
  const { tempo, bpm, disabled, canSlower, canFaster, note, onStep } = props;
  const off = disabled || tempo === null;
  return (
    <div className={`tp-key tp-tempo${off ? " is-off" : ""}`} role="group" aria-label="ความเร็วเพลงที่กำลังเล่น" title={note}>
      <span className="tp-key-label">ความเร็ว</span>
      <button
        type="button"
        className="tp-key-step"
        aria-label="ลดความเร็วเพลงที่กำลังเล่น ([)"
        title="ช้าลง ([)"
        disabled={off || !canSlower}
        onClick={() => onStep(-1)}
      >
        <Icon name="minus" size={22} />
      </button>
      <span className="tp-key-value" aria-live="polite">
        <b className={tempo !== null && tempo !== 1 ? "is-changed" : undefined}>
          {tempo === null ? "–" : tempoLabel(tempo)}
        </b>
        {bpm !== null && <small>{Math.round(bpm)} BPM</small>}
      </span>
      <button
        type="button"
        className="tp-key-step"
        aria-label="เพิ่มความเร็วเพลงที่กำลังเล่น (])"
        title="เร็วขึ้น (])"
        disabled={off || !canFaster}
        onClick={() => onStep(1)}
      >
        <Icon name="plus" size={22} />
      </button>
    </div>
  );
}

function VolumeControl(props: { volume: number; onChange: (volume: number) => void }) {
  const { volume, onChange } = props;
  const beforeMute = useRef(volume || 80);
  if (volume > 0) beforeMute.current = volume;
  return (
    <div className="tp-volume">
      <button
        type="button"
        className="tp-icon"
        aria-label={volume === 0 ? "เปิดเสียง" : "ปิดเสียง"}
        title={volume === 0 ? "เปิดเสียง" : "ปิดเสียง"}
        onClick={() => onChange(volume === 0 ? beforeMute.current : 0)}
      >
        <Icon name={volume === 0 ? "mute" : "volume"} size={22} />
      </button>
      <input
        type="range"
        className="tp-volume-range"
        min={0}
        max={100}
        step={5}
        value={volume}
        aria-label="ความดัง"
        aria-valuetext={`${volume} เปอร์เซ็นต์`}
        style={{ "--value": `${volume}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="tp-volume-value">{volume}</span>
    </div>
  );
}

export function Transport(props: {
  item: QueueItem | null;
  title: string | null;
  subtitle: string | null;
  source: "midi" | "youtube" | null;
  now: number;
  duration: number | null;
  paused: boolean;
  busy: boolean;
  canNext: boolean;
  onTogglePause: () => void;
  onNext: () => void;
  /** The next singer's introduction is up: Next starts the song now, Stop puts it back in the queue. */
  introShowing: boolean;
  /** The queue waits on the idle screen after the current song. */
  queueHeld: boolean;
  onToggleHold: () => void;
  onStop: () => void;
  onRestart: () => void;
  pitch: number | null;
  keyName: string | null;
  pitchNote?: string;
  onPitch: (pitch: number) => void;
  tempo: number | null;
  bpm: number | null;
  tempoNote?: string;
  canSlower: boolean;
  canFaster: boolean;
  onTempoStep: (direction: 1 | -1) => void;
  /**
   * The one-tap singer button: on a MIDI song it mutes the guide melody, on a
   * YouTube clip it cuts the vocals. `null` when the current source has neither.
   */
  vocalTool: "guide" | "vocals" | null;
  vocalOff: boolean;
  onToggleVocal: () => void;
  volume: number;
  onVolume: (volume: number) => void;
  mixerActive: boolean;
  onOpenMixer: () => void;
  full: boolean;
  onToggleFull: () => void;
  onOpenTv: () => void;
  stageOpen: boolean;
  onToggleStage: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}) {
  const active = props.source !== null;
  const progress =
    props.duration && props.duration > 0 ? Math.min(100, (props.now / props.duration) * 100) : 0;

  return (
    <footer className="transport">
      <div className="tp-progress" aria-hidden="true">
        <div style={{ width: `${progress}%` }} />
      </div>

      <div className="tp-now">
        {props.item ? (
          <CoverArt source={coverFor(props.item)} size={48} />
        ) : (
          <span className="cover cover-empty" style={{ "--cover-size": "48px" } as CSSProperties}>
            <Icon name="note" size={22} />
          </span>
        )}
        <span className="tp-now-text">
          <strong>{props.title ?? (props.busy ? "กำลังโหลด…" : "ยังไม่ได้เล่นเพลง")}</strong>
          <small>
            {props.source === "midi" && props.duration !== null
              ? `${clock(props.now)} / ${clock(props.duration)}`
              : props.source === "youtube"
                ? "YouTube"
                : "เลือกเพลงจากแผงด้านขวา"}
            {props.subtitle && ` · ${props.subtitle}`}
          </small>
        </span>
      </div>

      <div className="tp-main" role="group" aria-label="ควบคุมการเล่น">
        <button
          type="button"
          className="tp-icon"
          aria-label="ร้องใหม่ตั้งแต่ต้น"
          title="ร้องใหม่ตั้งแต่ต้น"
          disabled={!active || props.busy}
          onClick={props.onRestart}
        >
          <Icon name="restart" size={22} />
        </button>
        <button
          type="button"
          className="tp-play"
          aria-label={props.paused ? "เล่นต่อ (Space)" : "พักเพลง (Space)"}
          title={props.paused ? "เล่นต่อ (Space)" : "พักเพลง (Space)"}
          disabled={!active || props.busy}
          onClick={props.onTogglePause}
        >
          <Icon name={props.paused ? "play" : "pause"} size={28} />
        </button>
        <button
          type="button"
          className="tp-next primary"
          title={props.introShowing ? "ข้ามหน้าส่งไมค์ เริ่มเพลงเลย (N)" : "เพลงถัดไป (N)"}
          disabled={!props.introShowing && (props.busy || !props.canNext)}
          onClick={props.onNext}
        >
          <Icon name="next" size={20} />
          <span>{props.introShowing ? "เริ่มเลย" : "เพลงถัดไป"}</span>
        </button>
        <button
          type="button"
          className={`tp-chip tp-hold${props.queueHeld ? " is-on" : ""}`}
          aria-pressed={props.queueHeld}
          title={props.queueHeld ? "คิวพักอยู่ · กดเพื่อเล่นคิวต่อ" : "จบเพลงนี้แล้วพักคิวไว้ที่หน้าแรก"}
          onClick={props.onToggleHold}
        >
          <span>{props.queueHeld ? "▶ เล่นคิวต่อ" : "⏸ พักหลังเพลงนี้"}</span>
        </button>
        <button
          type="button"
          className="tp-icon"
          aria-label="หยุดเพลง"
          title="หยุดเพลง"
          disabled={!active && !props.introShowing}
          onClick={props.onStop}
        >
          <Icon name="stop" size={20} />
        </button>
      </div>

      <div className="tp-adjust">
        <KeyControl
          pitch={props.pitch}
          keyName={props.keyName}
          disabled={props.busy}
          note={props.pitchNote}
          onChange={props.onPitch}
        />
        <TempoControl
          tempo={props.tempo}
          bpm={props.bpm}
          disabled={props.busy}
          canSlower={props.canSlower}
          canFaster={props.canFaster}
          note={props.tempoNote}
          onStep={props.onTempoStep}
        />
      </div>


      <div className="tp-tools">
        <button
          type="button"
          className={`tp-chip tp-vocal${props.vocalOff ? " is-on" : ""}`}
          aria-pressed={props.vocalOff}
          disabled={!props.vocalTool}
          aria-label={
            props.vocalTool === "vocals"
              ? "ตัดเสียงร้องของคลิป (V)"
              : props.vocalTool === "guide"
                ? "ปิดทำนองนำ (V)"
                : "ตัดเสียงร้อง (ใช้ไม่ได้กับเพลงนี้)"
          }
          title={
            props.vocalTool === "vocals"
              ? "ตัดเสียงร้องของคลิป YouTube (V) · ปรับระดับได้ในแผงเสียง"
              : props.vocalTool === "guide"
                ? "ปิดทำนองนำของเพลง MIDI (V)"
                : "ยังไม่มีเพลงที่ตัดเสียงร้องได้"
          }
          onClick={props.onToggleVocal}
        >
          <Icon name={props.vocalOff ? "micOff" : "mic"} size={20} />
          <span>
            {props.vocalTool === "vocals"
              ? props.vocalOff ? "ตัดเสียงร้องอยู่" : "ตัดเสียงร้อง"
              : props.vocalOff ? "ปิดทำนองนำอยู่" : "ทำนองนำ"}
          </span>
        </button>
        <VolumeControl volume={props.volume} onChange={props.onVolume} />
        <button
          type="button"
          className={`tp-icon${props.mixerActive ? " is-on" : ""}`}
          aria-label={props.mixerActive ? "แผงปรับเสียง (มีการปรับอยู่)" : "แผงปรับเสียง"}
          title={props.mixerActive ? "มีการปรับเสียงอยู่" : "แผงปรับเสียง"}
          onClick={props.onOpenMixer}
        >
          <Icon name="sliders" size={22} />
          {props.mixerActive && <span className="tp-dot" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className={`tp-chip${props.stageOpen ? " is-on" : ""}`}
          aria-pressed={props.stageOpen}
          title={props.stageOpen ? "ปิดจอทีวี เวทีกลับมาที่จอนี้ (T)" : "เปิดเวทีบนจอทีวี (จอที่ 2) (T)"}
          onClick={props.onToggleStage}
        >
          <Icon name="tv" size={20} />
          <span>{props.stageOpen ? "ปิดจอทีวี" : "เปิดจอทีวี"}</span>
        </button>
        <button
          type="button"
          className="tp-icon"
          aria-label="QR ขอเพลง (Q)"
          title="QR ขอเพลง (Q)"
          onClick={props.onOpenTv}
        >
          <Icon name="qr" size={22} />
        </button>
        <button
          type="button"
          className="tp-icon"
          aria-label={props.full ? "ออกจากเต็มจอ (Esc)" : "เต็มจอ (F)"}
          title={props.full ? "ออกจากเต็มจอ (Esc)" : "เต็มจอ (F)"}
          onClick={props.onToggleFull}
        >
          <Icon name={props.full ? "exitFullscreen" : "fullscreen"} size={22} />
        </button>
        {!props.full && (
          <button
            type="button"
            className="tp-icon"
            aria-label={props.sidebarOpen ? "ซ่อนเมนูด้านข้าง (M)" : "แสดงเมนูด้านข้าง (M)"}
            aria-pressed={props.sidebarOpen}
            aria-controls="console"
            title={props.sidebarOpen ? "ซ่อนเมนูด้านข้าง (M)" : "แสดงเมนูด้านข้าง (M)"}
            onClick={props.onToggleSidebar}
          >
            <Icon name="sidebar" size={22} />
          </button>
        )}
      </div>
    </footer>
  );
}
