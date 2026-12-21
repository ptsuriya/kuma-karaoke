// Tablet admin settings (G7). The admin page on a phone or tablet sends a
// `setting` command with {key, value}; the desktop applies it and reports
// its current values in the snapshot so the tablet shows the real state.
// Keep in step with apps/backend-laravel/app/Support/HostSettings.php.
import type { ThemeId } from "../theme";

const THEMES: readonly ThemeId[] = ["kuma", "christmas", "newyear", "ocean", "sakura", "neon", "logo", "custom"];

export type HostSetting =
  | { key: "volume"; value: number }
  | { key: "vocal_cut"; value: number }
  | { key: "pitch"; value: number }
  | { key: "tempo"; value: number }
  | { key: "reverb"; value: number }
  | { key: "chorus"; value: number }
  | { key: "guide"; value: boolean }
  | { key: "paused"; value: boolean }
  | { key: "hold"; value: boolean }
  | { key: "drum_kit"; value: number | null }
  | { key: "eq_preset"; value: string }
  | { key: "theme"; value: ThemeId }
  | { key: "banner"; value: string };

/** What the desktop reports; every value is optional. */
export type HostSettingsSnapshot = {
  volume?: number;
  vocal_cut?: number;
  pitch?: number;
  tempo?: number;
  reverb?: number;
  chorus?: number;
  guide?: boolean;
  paused?: boolean;
  /** The queue waits after the current song (see App's queueHeld). */
  hold?: boolean;
  drum_kit?: number | null;
  eq_preset?: string;
  theme?: ThemeId;
  /** The resolved stage colours, so guest phones can match the TV. */
  theme_colors?: { stage: string; on_stage: string; primary: string; accent: string; bg: string; ink: string };
  banner?: string;
  /** What is playing, so the tablet can show the controls that apply. */
  source: "midi" | "youtube" | null;
  eq_presets: string[];
  drum_kits: { program: number; name: string }[];
};

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** A checked setting from a command payload, or null. */
export function parseSetting(payload: unknown): HostSetting | null {
  if (!payload || typeof payload !== "object") return null;
  const { key, value } = payload as { key?: unknown; value?: unknown };
  switch (key) {
    case "volume":
    case "vocal_cut":
      return isInt(value, 0, 100) ? { key, value } : null;
    case "pitch":
      return isInt(value, -6, 6) ? { key, value } : null;
    case "reverb":
    case "chorus":
      return isInt(value, 0, 200) ? { key, value } : null;
    case "tempo":
      return typeof value === "number" && value >= 0.7 && value <= 1.3 ? { key, value } : null;
    case "guide":
    case "paused":
    case "hold":
      return typeof value === "boolean" ? { key, value } : null;
    case "drum_kit":
      return value === null || isInt(value, 0, 127) ? { key, value } : null;
    case "eq_preset":
      return typeof value === "string" && value.length > 0 && value.length <= 40 ? { key, value } : null;
    case "theme":
      return typeof value === "string" && (THEMES as readonly string[]).includes(value)
        ? { key, value: value as ThemeId }
        : null;
    case "banner":
      return typeof value === "string" && value.length <= 80 ? { key, value } : null;
    default:
      return null;
  }
}

/** Thai label for the toast when a tablet changes something. */
export function settingLabel(setting: HostSetting): string {
  switch (setting.key) {
    case "volume":
      return `ความดัง ${setting.value}%`;
    case "vocal_cut":
      return `ตัดเสียงร้อง ${setting.value}%`;
    case "pitch":
      return `คีย์ ${setting.value > 0 ? "+" : ""}${setting.value}`;
    case "tempo":
      return `ความเร็ว ${Math.round(setting.value * 100)}%`;
    case "reverb":
      return `เสียงก้อง ${setting.value}%`;
    case "chorus":
      return `คอรัส ${setting.value}%`;
    case "guide":
      return setting.value ? "เปิดทำนองนำ" : "ปิดทำนองนำ";
    case "paused":
      return setting.value ? "พักเพลง" : "เล่นต่อ";
    case "hold":
      return setting.value ? "พักคิวหลังจบเพลงนี้" : "เล่นคิวต่อ";
    case "drum_kit":
      return "เปลี่ยนชุดกลอง";
    case "eq_preset":
      return `EQ ${setting.value}`;
    case "theme":
      return "เปลี่ยนธีม";
    case "banner":
      return "เปลี่ยนข้อความบนจอ";
  }
}
