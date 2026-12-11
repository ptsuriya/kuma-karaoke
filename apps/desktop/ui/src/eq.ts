/**
 * The 10-band graphic EQ shared by the MIDI engine (`crates/kuma-audio/src/eq.rs`)
 * and the YouTube embed (`src-tauri/youtube-embed.js`). Keep the three in step.
 */

export type EqKind = "lowshelf" | "peaking" | "highshelf";

export type EqBand = {
  hz: number;
  /** Short axis label. */
  label: string;
  /** What the band does to a voice or a band, for the tooltip. */
  hint: string;
  kind: EqKind;
};

export const EQ_BANDS: readonly EqBand[] = [
  { hz: 31.5, label: "31", hint: "ซับเบส สั่นที่พื้น", kind: "lowshelf" },
  { hz: 63, label: "63", hint: "เบสหนัก กระเดื่อง", kind: "peaking" },
  { hz: 125, label: "125", hint: "เบส ความอิ่ม", kind: "peaking" },
  { hz: 250, label: "250", hint: "อู้อี้ ก้องห้อง", kind: "peaking" },
  { hz: 500, label: "500", hint: "เนื้อเสียง โพรง", kind: "peaking" },
  { hz: 1000, label: "1k", hint: "กลาง เสียงพูด", kind: "peaking" },
  { hz: 2000, label: "2k", hint: "ความชัดของเสียงร้อง", kind: "peaking" },
  { hz: 4000, label: "4k", hint: "หัวเสียง ความคม", kind: "peaking" },
  { hz: 8000, label: "8k", hint: "ประกาย ฉาบ", kind: "peaking" },
  { hz: 16000, label: "16k", hint: "อากาศ ความโปร่ง", kind: "highshelf" },
];

export const EQ_Q = 1.41;
export const EQ_MAX_DB = 12;
export const EQ_COUNT = EQ_BANDS.length;

/** Gain in dB per band, low to high; always `EQ_COUNT` long. */
export type EqGains = number[];

export const FLAT_EQ: EqGains = Array.from({ length: EQ_COUNT }, () => 0);

export function clampGain(value: unknown) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, Math.round(number * 2) / 2));
}

/**
 * Reads stored gains: the current 10-band array, or the old five named
 * bands (90 Hz shelf, 250, 1k, 3k, 8 kHz shelf) spread onto the new ones.
 */
export function readEqGains(value: unknown): EqGains {
  if (Array.isArray(value)) {
    return Array.from({ length: EQ_COUNT }, (_, index) => clampGain(value[index] ?? 0));
  }
  if (value && typeof value === "object") {
    const old = value as Record<string, unknown>;
    const low = clampGain(old.low);
    const lowMid = clampGain(old.lowMid);
    const mid = clampGain(old.mid);
    const highMid = clampGain(old.highMid);
    const high = clampGain(old.high);
    const half = (a: number, b: number) => clampGain((a + b) / 2);
    return [low, low, half(low, lowMid), lowMid, half(lowMid, mid), mid, half(mid, highMid), highMid, high, high];
  }
  return [...FLAT_EQ];
}

export function sameEq(a: EqGains, b: EqGains) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function isFlat(gains: EqGains) {
  return gains.every((value) => value === 0);
}

export const EQ_PRESETS: ReadonlyArray<{ label: string; hint: string; gains: EqGains }> = [
  { label: "ปกติ", hint: "ไม่ปรับ", gains: FLAT_EQ },
  { label: "เบสแน่น", hint: "เพิ่มเบสและกระเดื่อง", gains: [3, 5, 4, 1, -1, 0, 0, 1, 1, 1] },
  { label: "ร้องชัด", hint: "ดันย่านเสียงร้อง ลดความอู้อี้", gains: [-2, -1, -1, -2, 0, 1, 3, 3, 1, 0] },
  { label: "ดนตรีสด", hint: "เบสอิ่ม กลางโปร่ง ปลายมีประกาย", gains: [1, 3, 2, -1, -2, 0, 1, 2, 3, 2] },
  { label: "ลูกทุ่ง", hint: "เบสอุ่น พิณและแคนเด่น", gains: [2, 3, 2, 0, 1, 2, 2, 1, 0, -1] },
  { label: "ห้องก้อง", hint: "ลดเสียงหึ่งและก้องของห้องโถง", gains: [-3, -2, -3, -4, -2, 0, 1, 1, 0, 0] },
  { label: "ลำโพงเล็ก", hint: "ชดเชยลำโพงที่เบสน้อย", gains: [0, 4, 4, 2, 0, -1, 0, 1, 2, 2] },
  { label: "ลดแหลม", hint: "ลดเสียงบาดหู", gains: [0, 0, 0, 0, 0, 0, -1, -3, -5, -6] },
];

/** Magnitude in dB of one RBJ cookbook biquad at `freq`. Mirrors `eq.rs`. */
function bandDb(band: EqBand, gainDb: number, freq: number, rate: number) {
  if (gainDb === 0) return 0;
  const a = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(band.hz, rate * 0.49)) / rate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (band.kind === "peaking") {
    const alpha = sin / (2 * EQ_Q);
    b0 = 1 + alpha * a; b1 = -2 * cos; b2 = 1 - alpha * a;
    a0 = 1 + alpha / a; a1 = -2 * cos; a2 = 1 - alpha / a;
  } else {
    const alpha = (sin / 2) * Math.SQRT2;
    const ax2 = 2 * Math.sqrt(a) * alpha;
    if (band.kind === "lowshelf") {
      b0 = a * (a + 1 - (a - 1) * cos + ax2); b1 = 2 * a * (a - 1 - (a + 1) * cos); b2 = a * (a + 1 - (a - 1) * cos - ax2);
      a0 = a + 1 + (a - 1) * cos + ax2; a1 = -2 * (a - 1 + (a + 1) * cos); a2 = a + 1 + (a - 1) * cos - ax2;
    } else {
      b0 = a * (a + 1 + (a - 1) * cos + ax2); b1 = -2 * a * (a - 1 + (a + 1) * cos); b2 = a * (a + 1 + (a - 1) * cos - ax2);
      a0 = a + 1 - (a - 1) * cos + ax2; a1 = 2 * (a - 1 - (a + 1) * cos); a2 = a + 1 - (a - 1) * cos - ax2;
    }
  }
  const w = (2 * Math.PI * freq) / rate;
  const re = (x0: number, x1: number, x2: number) => x0 + x1 * Math.cos(w) + x2 * Math.cos(2 * w);
  const im = (x1: number, x2: number) => -(x1 * Math.sin(w) + x2 * Math.sin(2 * w));
  const num = re(b0, b1, b2) ** 2 + im(b1, b2) ** 2;
  const den = re(a0, a1, a2) ** 2 + im(a1, a2) ** 2;
  return 10 * Math.log10(num / den);
}

/** The whole chain's response in dB at `freq`. */
export function responseDb(gains: EqGains, freq: number, rate = 48_000) {
  return EQ_BANDS.reduce((sum, band, index) => sum + bandDb(band, gains[index] ?? 0, freq, rate), 0);
}
