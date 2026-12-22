import type { AiState } from "../aiVocal";
import { WEB_MODE } from "../web/mode";
import {
  EQ_BANDS,
  EQ_MAX_DB,
  EQ_PRESETS,
  FLAT_EQ,
  clampGain,
  isFlat,
  responseDb,
  sameEq,
  type EqGains,
} from "../eq";
import { Fold } from "./Fold";
import { Icon } from "./Icon";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

export type { EqGains } from "../eq";

export type MixerSource = "midi" | "youtube";

/** MIDI reverb and chorus in percent of what the song sends, and the drum kit (`null` = the song's). */
export type SynthFx = { reverb: number; chorus: number; drumKit: number | null };
export const DEFAULT_SYNTH_FX: SynthFx = { reverb: 100, chorus: 100, drumKit: null };
export type DrumKit = { program: number; name: string };

export type MixerChannel = {
  channel: number;
  note_count: number;
  program: number | null;
  is_likely_melody: boolean;
};

function formatGain(value: number) {
  const text = Number.isInteger(value) ? String(Math.abs(value)) : Math.abs(value).toFixed(1);
  if (value > 0) return `+${text}`;
  if (value < 0) return `−${text}`;
  return "0";
}

function formatHz(hz: number) {
  return hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`;
}

function SourceSwitch(props: {
  value: MixerSource;
  playingSource: MixerSource | null;
  onChange: (source: MixerSource) => void;
}) {
  return (
    <div className="mixer-source-switch" role="group" aria-label="แหล่งเสียง">
      {(["midi", "youtube"] as const).map((source) => (
        <button
          key={source}
          type="button"
          className={props.value === source ? "active" : ""}
          aria-pressed={props.value === source}
          onClick={() => props.onChange(source)}
        >
          {source === "midi" ? "เพลง MIDI" : "YouTube"}
          {props.playingSource === source && <small> ● กำลังเล่น</small>}
        </button>
      ))}
    </div>
  );
}

// Graph geometry, in SVG units.
const GRAPH_W = 400;
const GRAPH_H = 150;
const GRAPH_PAD = 14;
const F_MIN = 20;
const F_MAX = 20_000;
const DB_SPAN = EQ_MAX_DB + 3;

const xOf = (hz: number) =>
  (Math.log10(hz / F_MIN) / Math.log10(F_MAX / F_MIN)) * GRAPH_W;
const yOf = (db: number) =>
  GRAPH_PAD + ((DB_SPAN - Math.max(-DB_SPAN, Math.min(DB_SPAN, db))) / (2 * DB_SPAN)) * (GRAPH_H - 2 * GRAPH_PAD);
const dbOfY = (y: number) =>
  DB_SPAN - ((y - GRAPH_PAD) / (GRAPH_H - 2 * GRAPH_PAD)) * 2 * DB_SPAN;

/** Log-spaced frequencies the curve is drawn through. */
const CURVE_FREQS = Array.from({ length: 160 }, (_, index) => F_MIN * (F_MAX / F_MIN) ** (index / 159));

/**
 * The response curve of the whole EQ, with a handle per band. Dragging
 * anywhere moves the band nearest the pointer; double-click resets it.
 */
function EqGraph(props: {
  gains: EqGains;
  bypass: boolean;
  onBand: (index: number, value: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { gains, bypass } = props;
  const svg = useRef<SVGSVGElement>(null);
  const [active, setActiveState] = useState<number | null>(null);
  // The band being dragged, readable before the next render.
  const activeRef = useRef<number | null>(null);
  const setActive = (index: number | null) => {
    activeRef.current = index;
    setActiveState(index);
  };
  const curve = useMemo(() => {
    const points = CURVE_FREQS.map((hz) => `${xOf(hz).toFixed(1)},${yOf(responseDb(gains, hz)).toFixed(1)}`);
    return {
      line: `M${points.join("L")}`,
      area: `M0,${yOf(0)}L${points.join("L")}L${GRAPH_W},${yOf(0)}Z`,
    };
  }, [gains]);

  function locate(event: ReactPointerEvent<SVGSVGElement>) {
    const box = svg.current!.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * GRAPH_W;
    const y = ((event.clientY - box.top) / box.height) * GRAPH_H;
    return { x, y };
  }
  function nearest(x: number) {
    let best = 0;
    EQ_BANDS.forEach((band, index) => {
      if (Math.abs(xOf(band.hz) - x) < Math.abs(xOf(EQ_BANDS[best].hz) - x)) best = index;
    });
    return best;
  }

  return (
    <svg
      ref={svg}
      className={`eq-graph${bypass ? " is-bypassed" : ""}`}
      viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
      role="img"
      aria-label={`กราฟอีควอไลเซอร์ ${EQ_BANDS.map((band, index) => `${band.label} ${formatGain(gains[index])} dB`).join(", ")}`}
      onPointerDown={(event) => {
        const { x, y } = locate(event);
        const index = nearest(x);
        setActive(index);
        props.onDragStart();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Not a live pointer (a synthetic event): dragging still works inside the graph.
        }
        props.onBand(index, clampGain(dbOfY(y)));
      }}
      onPointerMove={(event) => {
        if (activeRef.current === null) return;
        props.onBand(activeRef.current, clampGain(dbOfY(locate(event).y)));
      }}
      onPointerUp={() => {
        setActive(null);
        props.onDragEnd();
      }}
      onPointerCancel={() => {
        setActive(null);
        props.onDragEnd();
      }}
      onDoubleClick={(event) => props.onBand(nearest(locate(event as unknown as ReactPointerEvent<SVGSVGElement>).x), 0)}
    >
      {[-12, -6, 6, 12].map((db) => (
        <g key={db} className="eq-grid">
          <line x1={0} x2={GRAPH_W} y1={yOf(db)} y2={yOf(db)} />
          <text x={4} y={yOf(db) - 3}>{db > 0 ? `+${db}` : db}</text>
        </g>
      ))}
      {[100, 1000, 10_000].map((hz) => (
        <line key={hz} className="eq-grid eq-decade" x1={xOf(hz)} x2={xOf(hz)} y1={0} y2={GRAPH_H} />
      ))}
      <line className="eq-zero" x1={0} x2={GRAPH_W} y1={yOf(0)} y2={yOf(0)} />
      <path className="eq-area" d={curve.area} />
      <path className="eq-curve" d={curve.line} />
      {EQ_BANDS.map((band, index) => (
        <circle
          key={band.hz}
          className={`eq-handle${active === index ? " is-active" : ""}${gains[index] !== 0 ? " is-set" : ""}`}
          cx={xOf(band.hz)}
          cy={yOf(gains[index])}
          r={active === index ? 7 : 5}
        />
      ))}
    </svg>
  );
}

/** A vertical fader per band, under the graph; the keyboard route to every band. */
function EqFaders(props: {
  gains: EqGains;
  onBand: (index: number, value: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  return (
    <div className="eq-faders">
      {EQ_BANDS.map((band, index) => {
        const value = props.gains[index];
        return (
          <label key={band.hz} className="eq-fader" title={`${formatHz(band.hz)} · ${band.hint} · ดับเบิลคลิกเพื่อกลับเป็น 0`}>
            <span className={`eq-fader-value${value === 0 ? "" : value > 0 ? " boost" : " cut"}`}>{formatGain(value)}</span>
            <input
              className={value === 0 ? "" : value > 0 ? "boost" : "cut"}
              type="range"
              min={-EQ_MAX_DB}
              max={EQ_MAX_DB}
              step={0.5}
              value={value}
              aria-label={`${formatHz(band.hz)} ${band.hint}`}
              aria-valuetext={`${formatGain(value)} dB`}
              style={{ "--eq-fill": `${((value + EQ_MAX_DB) / (2 * EQ_MAX_DB)) * 100}%` } as CSSProperties}
              onChange={(event) => props.onBand(index, Number(event.target.value))}
              onDoubleClick={() => props.onBand(index, 0)}
              onPointerDown={props.onDragStart}
              onPointerUp={props.onDragEnd}
              onPointerCancel={props.onDragEnd}
            />
            <span className="eq-fader-hz">{band.label}</span>
          </label>
        );
      })}
    </div>
  );
}

/** Reverb, chorus and drum kit of the MIDI synth (G6). */
function SynthFxSection(props: { value: SynthFx; kits: DrumKit[]; onChange: (value: SynthFx) => void }) {
  const { value, kits, onChange } = props;
  const amount = (label: string, hint: string, key: "reverb" | "chorus") => (
    <label className="fx-row" title={hint}>
      <span className="fx-label">
        <strong>{label}</strong>
        <small>{hint}</small>
      </span>
      <input
        className="mixer-range vocal-range"
        type="range"
        min={0}
        max={200}
        step={10}
        value={value[key]}
        aria-valuetext={`${value[key]} เปอร์เซ็นต์`}
        style={{ "--mixer-value": `${value[key] / 2}%` } as CSSProperties}
        onChange={(event) => onChange({ ...value, [key]: Number(event.target.value) })}
        onDoubleClick={() => onChange({ ...value, [key]: 100 })}
      />
      <button
        type="button"
        className={`fx-value${value[key] === 100 ? "" : " changed"}`}
        title="แตะเพื่อกลับเป็นตามเพลง (100%)"
        onClick={() => onChange({ ...value, [key]: 100 })}
      >
        {value[key]}%
      </button>
    </label>
  );
  return (
    <div className="fx-section">
      <div className="fold-tools">
        <button
          type="button"
          disabled={value.reverb === 100 && value.chorus === 100 && value.drumKit === null}
          onClick={() => onChange(DEFAULT_SYNTH_FX)}
        >
          ตามเพลง
        </button>
      </div>
      {amount("เสียงก้อง", "ความก้องเหมือนเล่นในห้องโถง", "reverb")}
      {amount("คอรัส", "ความกว้าง ความฉ่ำของเครื่องดนตรี", "chorus")}
      <label className="fx-row fx-kit">
        <span className="fx-label">
          <strong>ชุดกลอง</strong>
          <small>{kits.length > 0 ? `มี ${kits.length} ชุดใน SoundFont นี้` : "SoundFont นี้ไม่มีชุดกลองให้เลือก"}</small>
        </span>
        <select
          value={value.drumKit === null ? "" : String(value.drumKit)}
          disabled={kits.length === 0}
          onChange={(event) =>
            onChange({ ...value, drumKit: event.target.value === "" ? null : Number(event.target.value) })
          }
        >
          <option value="">ตามเพลง</option>
          {kits.map((kit) => (
            <option key={kit.program} value={kit.program}>
              {kit.name || `ชุดที่ ${kit.program + 1}`}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function PresetChips(props: { value: EqGains; onApply: (value: EqGains) => void }) {
  return (
    <div className="mixer-presets" aria-label="พรีเซ็ตอีควอไลเซอร์">
      {EQ_PRESETS.map((preset) => (
        <button
          key={preset.label}
          type="button"
          title={preset.hint}
          aria-pressed={sameEq(props.value, preset.gains)}
          onClick={() => props.onApply([...preset.gains])}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
}

function LoudnessSwitch(props: { value: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      className="mixer-loudness"
      aria-checked={props.value}
      onClick={() => props.onChange(!props.value)}
    >
      <span>
        <strong>ความดังสม่ำเสมอ</strong>
        <small>
          {props.value
            ? "เปิด · ทุกเพลงดังใกล้เคียงกัน ทั้ง MIDI และ YouTube"
            : "ปิด · เล่นตามความดังเดิมของแต่ละเพลง"}
        </small>
      </span>
      <span className="mixer-toggle" aria-hidden="true" />
    </button>
  );
}

const AI_STATUS: Record<AiState, string> = {
  off: "AI จะโหลดเมื่อเลื่อนตัดเสียงร้องตอนเล่น YouTube",
  loading: "กำลังโหลด AI… ระหว่างนี้ตัดแบบซ้าย-ขวา",
  ready: "AI พร้อม ภาพและเสียงจะช้าลงพร้อมกันราว 0.6 วินาที",
  unsupported: "เครื่องนี้ใช้ AI ไม่ได้ (ไม่มี WebGPU) ตัดแบบซ้าย-ขวาแทน",
  slow: "การ์ดจอช้าเกินไปสำหรับ AI ตัดแบบซ้าย-ขวาแทน",
  error: "โหลด AI ไม่ได้ ตัดแบบซ้าย-ขวาแทน",
};

function VocalCutRow(props: {
  value: number;
  onChange: (value: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  ai: boolean;
  aiState: AiState;
  onAiChange: (value: boolean) => void;
}) {
  const label = props.value === 0 ? "ปิด" : `${props.value} %`;
  return (
    <div className="mixer-vocal">
      <div className="mixer-section-heading">
        <strong>ตัดเสียงร้อง (YouTube)</strong>
        <b>{label}</b>
      </div>
      <div className="mixer-vocal-controls">
        <button
          type="button"
          className="mixer-step"
          aria-label="ลดการตัดเสียงร้อง 10 เปอร์เซ็นต์"
          disabled={props.value <= 0}
          onClick={() => props.onChange(Math.max(0, props.value - 10))}
        >
        <Icon name="minus" size={20} />
      </button>
        <input
          className="mixer-range vocal-range"
          type="range"
          min={0}
          max={100}
          step={5}
          value={props.value}
          aria-label="ตัดเสียงร้อง (YouTube)"
          aria-valuetext={label}
          style={{ "--mixer-value": `${props.value}%` } as CSSProperties}
          onChange={(event) => props.onChange(Number(event.target.value))}
          onPointerDown={props.onDragStart}
          onPointerUp={() => {
            props.onChange(props.value);
            props.onDragEnd();
          }}
          onPointerCancel={props.onDragEnd}
        />
        <button
          type="button"
          className="mixer-step"
          aria-label="เพิ่มการตัดเสียงร้อง 10 เปอร์เซ็นต์"
          disabled={props.value >= 100}
          onClick={() => props.onChange(Math.min(100, props.value + 10))}
        >
        <Icon name="plus" size={20} />
      </button>
      </div>
      <p className="mixer-caption">
        ตัดแบบซ้าย-ขวา ได้ผลดีกับบางเพลงเท่านั้น เสียงร้องอาจเหลืออยู่บ้าง
      </p>
      <label className="mixer-ai">
        <input
          type="checkbox"
          checked={props.ai}
          onChange={(event) => props.onAiChange(event.target.checked)}
        />
        ตัดด้วย AI
      </label>
      <small className="mixer-ai-status" role="status">
        {props.ai ? AI_STATUS[props.aiState] : "ตัดแบบซ้าย-ขวา ได้ผลดีกับบางเพลง"}
      </small>
    </div>
  );
}

function ChannelMuteList(props: {
  channels: MixerChannel[] | null;
  muted: number[];
  onToggle: (channel: number) => void;
}) {
  if (!props.channels) {
    return <p className="mixer-caption">รายชื่อช่องเสียงจะขึ้นเมื่อเล่นเพลง MIDI</p>;
  }
  return (
    <div className="mixer-channels">
      <ul>
        {props.channels.map((channel) => {
          const muted = props.muted.includes(channel.channel);
          const name = channel.channel === 9
            ? "กลอง"
            : channel.program === null ? "" : INSTRUMENTS[channel.program >> 3];
          return (
            <li key={channel.channel} className={muted ? "muted" : undefined}>
              <span>
                <strong>ช่อง {channel.channel}</strong>{name && ` · ${name}`}
                {channel.is_likely_melody && <em> ★ ทำนองนำ</em>}
              </span>
              <button
                type="button"
                aria-pressed={muted}
                aria-label={`ปิดเสียงช่อง ${channel.channel}`}
                onClick={() => props.onToggle(channel.channel)}
              >
                <Icon name={muted ? "mute" : "volume"} size={18} />
                {muted ? "เงียบ" : "ดัง"}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** General MIDI instrument families, eight programs each. */
const INSTRUMENTS = [
  "เปียโน", "เครื่องเคาะทำนอง", "ออร์แกน", "กีตาร์", "เบส", "เครื่องสาย", "วงเครื่องสาย/คอรัส", "ทองเหลือง",
  "แซกโซโฟน/ปี่", "ขลุ่ย", "ซินธ์ลีด", "ซินธ์แพด", "ซินธ์เอฟเฟกต์", "พื้นเมือง", "เครื่องกระทบ", "เสียงเอฟเฟกต์",
];

export type MixerPanelProps = {
  hidden: boolean;
  youtubeAudioAvailable: boolean;
  playingSource: MixerSource | null;
  midiEq: EqGains;
  youtubeEq: EqGains;
  onEqChange: (source: MixerSource, gains: EqGains) => void;
  /** A/B: both outputs play flat while on; the settings are kept. */
  eqBypass: boolean;
  onEqBypassChange: (value: boolean) => void;
  vocalCut: number;
  onVocalCutChange: (value: number) => void;
  vocalAi: boolean;
  aiState: AiState;
  onVocalAiChange: (value: boolean) => void;
  channels: MixerChannel[] | null;
  mutedChannels: number[];
  muteGuide: boolean;
  onMuteChange: (channels: number[]) => void;
  onMuteGuideChange: (value: boolean) => void;
  loudness: boolean;
  onLoudnessChange: (value: boolean) => void;
  synthFx: SynthFx;
  drumKits: DrumKit[];
  onSynthFxChange: (value: SynthFx) => void;
};

function MixerPanelImpl(props: MixerPanelProps) {
  const [source, setSource] = useState<MixerSource>(props.playingSource ?? "midi");
  const [draftEq, setDraftEq] = useState<EqGains>(props.midiEq);
  const [draftVocalCut, setDraftVocalCut] = useState(props.vocalCut);
  const draggingEq = useRef(false);
  const draggingVocal = useRef(false);

  useEffect(() => {
    if (props.youtubeAudioAvailable && props.playingSource) setSource(props.playingSource);
    else if (!props.youtubeAudioAvailable) setSource("midi");
  }, [props.playingSource, props.youtubeAudioAvailable]);

  const selectedEq = source === "midi" ? props.midiEq : props.youtubeEq;
  useEffect(() => {
    if (!draggingEq.current) setDraftEq(selectedEq);
  }, [selectedEq]);

  useEffect(() => {
    if (!draggingVocal.current) setDraftVocalCut(props.vocalCut);
  }, [props.vocalCut]);

  const hasMelody = props.channels?.some((channel) => channel.is_likely_melody) ?? false;
  const selectedSourceLabel = source === "midi" ? "เพลง MIDI" : "YouTube";
  const youtubeOnMac = !props.youtubeAudioAvailable && props.playingSource === "youtube";

  function updateBand(index: number, value: number) {
    const gain = clampGain(value);
    if (draftEq[index] === gain) return;
    const next = draftEq.map((current, at) => (at === index ? gain : current));
    setDraftEq(next);
    props.onEqChange(source, next);
  }

  function applyPreset(gains: EqGains) {
    setDraftEq(gains);
    props.onEqChange(source, gains);
  }

  function updateVocal(value: number) {
    const next = Math.max(0, Math.min(100, value));
    setDraftVocalCut(next);
    props.onVocalCutChange(next);
  }

  const selectedMuteChannels = useMemo(() => {
    const muted = new Set(props.mutedChannels);
    if (props.muteGuide) {
      props.channels?.forEach((channel) => {
        if (channel.is_likely_melody) muted.add(channel.channel);
      });
    }
    return [...muted].sort((a, b) => a - b);
  }, [props.channels, props.muteGuide, props.mutedChannels]);

  return (
    <section className="panel mixer-panel" hidden={props.hidden}>
      {props.youtubeAudioAvailable && (
        <SourceSwitch value={source} playingSource={props.playingSource} onChange={setSource} />
      )}

      {youtubeOnMac && (
        <p className="mixer-notice" role="status">
          {WEB_MODE
            ? "ยังไม่พบส่วนเสริม KUMA Key ใน Chrome นี้ คลิปใช้เสียงต้นฉบับ "
            : "กำลังเล่นคลิป YouTube: บน Mac คลิปใช้เสียงต้นฉบับ ปรับคีย์ ตัดเสียงร้อง และ EQ ไม่ได้ "}
          ค่าด้านล่างจะใช้กับเพลง MIDI ถัดไป
        </p>
      )}

      {/* What a singer asks for mid-song stays in sight; the rest folds away. */}
      {props.youtubeAudioAvailable && source === "youtube" ? (
          <VocalCutRow
            value={draftVocalCut}
            onChange={updateVocal}
            onDragStart={() => { draggingVocal.current = true; }}
            onDragEnd={() => { draggingVocal.current = false; }}
            ai={props.vocalAi}
            aiState={props.aiState}
            onAiChange={props.onVocalAiChange}
          />
      ) : (
        (props.channels === null || hasMelody) && (
            <button
              type="button"
              className={`mixer-guide ${props.muteGuide ? "pressed" : ""}`}
              aria-pressed={props.muteGuide}
              onClick={() => props.onMuteGuideChange(!props.muteGuide)}
            >
              {props.muteGuide ? "ทำนองนำปิดอยู่ · แตะเพื่อเปิด" : "ปิดทำนองนำ (Guide)"}
            </button>
        )
      )}

      <div className={youtubeOnMac ? "mixer-eq is-inactive" : "mixer-eq"}>
      <div className="mixer-heading">
        <h2>{props.youtubeAudioAvailable ? "อีควอไลเซอร์" : "อีควอไลเซอร์ · เพลง MIDI"}</h2>
        <span className="eq-actions">
          <button
            type="button"
            className={`eq-bypass${props.eqBypass ? " is-on" : ""}`}
            aria-pressed={props.eqBypass}
            title="ปิด EQ ชั่วคราวเพื่อเทียบกับเสียงเดิม ค่าที่ปรับไว้ยังอยู่"
            onClick={() => props.onEqBypassChange(!props.eqBypass)}
          >
            {props.eqBypass ? "ฟังเสียงเดิมอยู่" : "เทียบเสียงเดิม"}
          </button>
          <button type="button" disabled={isFlat(draftEq)} onClick={() => applyPreset([...FLAT_EQ])}>
            รีเซ็ต
          </button>
        </span>
      </div>
      <PresetChips value={draftEq} onApply={applyPreset} />
      </div>

      <Fold id="eq" title="EQ ละเอียด 10 ย่าน" changed={!isFlat(draftEq)} value={props.eqBypass ? "ฟังเสียงเดิมอยู่" : EQ_PRESETS.find((preset) => sameEq(preset.gains, draftEq))?.label ?? "ปรับเอง"}>
      <div className="eq-panel">
        <EqGraph
          gains={draftEq}
          bypass={props.eqBypass}
          onBand={updateBand}
          onDragStart={() => { draggingEq.current = true; }}
          onDragEnd={() => { draggingEq.current = false; }}
        />
        <EqFaders
          gains={draftEq}
          onBand={updateBand}
          onDragStart={() => { draggingEq.current = true; }}
          onDragEnd={() => { draggingEq.current = false; }}
        />
      </div>
      </Fold>

      {!(props.youtubeAudioAvailable && source === "youtube") && (
        <>
          <Fold
            id="synth"
            title="เสียงก้อง คอรัส ชุดกลอง"
            changed={props.synthFx.reverb !== 100 || props.synthFx.chorus !== 100 || props.synthFx.drumKit !== null}
          >
            <SynthFxSection value={props.synthFx} kits={props.drumKits} onChange={props.onSynthFxChange} />
          </Fold>
          <Fold
            id="channels"
            title="ช่องเสียง MIDI"
            changed={props.mutedChannels.length > 0}
            value={props.channels ? `${props.channels.length} ช่อง` : undefined}
          >
            <ChannelMuteList
              channels={props.channels}
              muted={selectedMuteChannels}
              onToggle={(channel) => {
                const next = new Set(props.mutedChannels);
                if (next.has(channel)) next.delete(channel);
                else next.add(channel);
                props.onMuteChange([...next].sort((a, b) => a - b));
              }}
            />
          </Fold>
        </>
      )}

      <Fold id="loudness" title="ความดังสม่ำเสมอ" changed={!props.loudness} value={props.loudness ? "เปิด" : "ปิด"}>
        <LoudnessSwitch value={props.loudness} onChange={props.onLoudnessChange} />
      </Fold>

      <span className="sr-only">กำลังปรับ {selectedSourceLabel}</span>
    </section>
  );
}

export const MixerPanel = memo(MixerPanelImpl, (prev, next) =>
  prev.hidden === next.hidden &&
  prev.youtubeAudioAvailable === next.youtubeAudioAvailable &&
  prev.playingSource === next.playingSource &&
  sameEq(prev.midiEq, next.midiEq) &&
  sameEq(prev.youtubeEq, next.youtubeEq) &&
  prev.eqBypass === next.eqBypass &&
  prev.vocalCut === next.vocalCut &&
  prev.vocalAi === next.vocalAi &&
  prev.aiState === next.aiState &&
  prev.channels === next.channels &&
  prev.mutedChannels === next.mutedChannels &&
  prev.muteGuide === next.muteGuide &&
  prev.loudness === next.loudness &&
  prev.synthFx === next.synthFx &&
  prev.drumKits === next.drumKits,
);
