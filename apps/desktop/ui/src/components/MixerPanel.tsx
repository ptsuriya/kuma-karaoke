import type { AiState } from "../aiVocal";
import { Icon } from "./Icon";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

export type EqGains = {
  low: number;
  lowMid: number;
  mid: number;
  highMid: number;
  high: number;
};

export type MixerSource = "midi" | "youtube";

export type MixerChannel = {
  channel: number;
  note_count: number;
  program: number | null;
  is_likely_melody: boolean;
};

const BANDS: Array<{ key: keyof EqGains; label: string; frequency: string }> = [
  { key: "low", label: "ทุ้ม", frequency: "90 Hz" },
  { key: "lowMid", label: "กลางต่ำ", frequency: "250 Hz" },
  { key: "mid", label: "กลาง", frequency: "1 kHz" },
  { key: "highMid", label: "กลางสูง", frequency: "3 kHz" },
  { key: "high", label: "แหลม", frequency: "8 kHz" },
];

const PRESETS: Array<{ label: string; gains: EqGains }> = [
  { label: "ปกติ", gains: { low: 0, lowMid: 0, mid: 0, highMid: 0, high: 0 } },
  { label: "เบสแน่น", gains: { low: 5, lowMid: 2, mid: 0, highMid: 0, high: 1 } },
  { label: "ร้องชัด", gains: { low: -2, lowMid: 0, mid: 3, highMid: 3, high: 1 } },
  { label: "ลดแหลม", gains: { low: 0, lowMid: 0, mid: 0, highMid: -3, high: -5 } },
];

const emptyEq: EqGains = { low: 0, lowMid: 0, mid: 0, highMid: 0, high: 0 };

function equalEq(a: EqGains, b: EqGains) {
  return BANDS.every(({ key }) => a[key] === b[key]);
}

function formatGain(value: number) {
  if (value > 0) return `+${value} dB`;
  if (value < 0) return `−${Math.abs(value)} dB`;
  return "0 dB";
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

function EqBandRow(props: {
  band: (typeof BANDS)[number];
  value: number;
  onChange: (value: number) => void;
  onReset: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { band, value, onChange, onReset, onDragStart, onDragEnd } = props;
  const rangeStyle = {
    "--mixer-value": `${((value + 8) / 16) * 100}%`,
  } as CSSProperties;
  return (
    <div className="mixer-band-row">
      <span className="mixer-band-label">
        <strong>{band.label}</strong>
        <small>{band.frequency}</small>
      </span>
      <button
        type="button"
        className="mixer-step"
        aria-label={`ลด${band.label} 1 dB`}
        disabled={value <= -8}
        onClick={() => onChange(value - 1)}
      >
        <Icon name="minus" size={20} />
      </button>
      <input
        className={`mixer-range ${value === 0 ? "centered" : value > 0 ? "boost" : "cut"}`}
        type="range"
        min={-8}
        max={8}
        step={1}
        value={value}
        aria-label={band.label}
        aria-valuetext={`${band.label} ${formatGain(value)}`}
        style={rangeStyle}
        onChange={(event) => onChange(Number(event.target.value))}
        onDoubleClick={onReset}
        onPointerDown={onDragStart}
        onPointerUp={() => {
          onChange(value);
          onDragEnd();
        }}
        onPointerCancel={onDragEnd}
      />
      <button
        type="button"
        className="mixer-step"
        aria-label={`เพิ่ม${band.label} 1 dB`}
        disabled={value >= 8}
        onClick={() => onChange(value + 1)}
      >
        <Icon name="plus" size={20} />
      </button>
      <button
        type="button"
        className={`mixer-value ${value === 0 ? "" : "changed"}`}
        title="แตะเพื่อกลับเป็น 0"
        onClick={onReset}
      >
        {formatGain(value)}
      </button>
    </div>
  );
}

function PresetChips(props: { value: EqGains; onApply: (value: EqGains) => void }) {
  return (
    <div className="mixer-presets" aria-label="พรีเซ็ตอีควอไลเซอร์">
      {PRESETS.map((preset) => (
        <button
          key={preset.label}
          type="button"
          aria-pressed={equalEq(props.value, preset.gains)}
          onClick={() => props.onApply(preset.gains)}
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
    <details className="mixer-channels" open={props.channels.length > 0}>
      <summary>ช่องเสียงทั้งหมด ({props.channels.length})</summary>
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
    </details>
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

  const selectedValues = useMemo(() => BANDS.map(({ key }) => draftEq[key]), [draftEq]);
  const hasMelody = props.channels?.some((channel) => channel.is_likely_melody) ?? false;
  const selectedSourceLabel = source === "midi" ? "เพลง MIDI" : "YouTube";

  function updateBand(key: keyof EqGains, value: number) {
    const next = { ...draftEq, [key]: Math.max(-8, Math.min(8, value)) };
    setDraftEq(next);
    props.onEqChange(source, next);
  }

  function resetBand(key: keyof EqGains) {
    updateBand(key, 0);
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

      <LoudnessSwitch value={props.loudness} onChange={props.onLoudnessChange} />

      <div className="mixer-heading">
        <h2>{props.youtubeAudioAvailable ? "อีควอไลเซอร์" : "อีควอไลเซอร์ · เพลง MIDI"}</h2>
        <button type="button" onClick={() => applyPreset(emptyEq)}>รีเซ็ตทั้งหมด</button>
      </div>
      <PresetChips value={draftEq} onApply={applyPreset} />
      <div className="mixer-bands" data-values={selectedValues.join(",")}>
        {BANDS.map((band) => (
          <EqBandRow
            key={band.key}
            band={band}
            value={draftEq[band.key]}
            onChange={(value) => updateBand(band.key, value)}
            onReset={() => resetBand(band.key)}
            onDragStart={() => { draggingEq.current = true; }}
            onDragEnd={() => { draggingEq.current = false; }}
          />
        ))}
      </div>

      {!props.youtubeAudioAvailable && props.playingSource === "youtube" && (
        <p className="mixer-caption">บน Mac คลิป YouTube ใช้เสียงต้นฉบับ ตัดเสียงร้อง ปรับคีย์ และ EQ ใช้กับคลิปไม่ได้</p>
      )}

      {props.youtubeAudioAvailable && source === "youtube" ? (
        <div className="mixer-divider">
          <VocalCutRow
            value={draftVocalCut}
            onChange={updateVocal}
            onDragStart={() => { draggingVocal.current = true; }}
            onDragEnd={() => { draggingVocal.current = false; }}
            ai={props.vocalAi}
            aiState={props.aiState}
            onAiChange={props.onVocalAiChange}
          />
        </div>
      ) : (
        <div className="mixer-divider mixer-channel-section">
          <h2>ช่องเสียง MIDI</h2>
          {(props.channels === null || hasMelody) && (
            <button
              type="button"
              className={`mixer-guide ${props.muteGuide ? "pressed" : ""}`}
              aria-pressed={props.muteGuide}
              onClick={() => props.onMuteGuideChange(!props.muteGuide)}
            >
              {props.muteGuide ? "ทำนองนำปิดอยู่ · แตะเพื่อเปิด" : "ปิดทำนองนำ (Guide)"}
            </button>
          )}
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
        </div>
      )}

      <span className="sr-only">กำลังปรับ {selectedSourceLabel}</span>
    </section>
  );
}

export const MixerPanel = memo(MixerPanelImpl, (prev, next) =>
  prev.hidden === next.hidden &&
  prev.youtubeAudioAvailable === next.youtubeAudioAvailable &&
  prev.playingSource === next.playingSource &&
  equalEq(prev.midiEq, next.midiEq) &&
  equalEq(prev.youtubeEq, next.youtubeEq) &&
  prev.vocalCut === next.vocalCut &&
  prev.vocalAi === next.vocalAi &&
  prev.aiState === next.aiState &&
  prev.channels === next.channels &&
  prev.mutedChannels === next.mutedChannels &&
  prev.muteGuide === next.muteGuide &&
  prev.loudness === next.loudness,
);
