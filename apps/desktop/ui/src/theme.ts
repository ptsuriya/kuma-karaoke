// Themes: every colour in App.css comes from a handful of CSS variables, so a
// theme is a small palette written onto :root. Presets, a palette taken from
// an uploaded logo, and a custom palette from four colour pickers all go
// through `paletteToTokens`. The choice lives in localStorage, so the TV
// window (another window on the same origin) follows through `storage` events.
import { useEffect, useState } from "react";

/** The colours a theme picks. Everything else is derived from these. */
export type Palette = {
  /** Console background. */
  bg: string;
  /** Text and outlines on the console: must be dark on `bg`. */
  ink: string;
  /** The TV / stage backdrop. */
  stage: string;
  /** Text on the stage. */
  onStage: string;
  /** Main colour: buttons' shadow, highlights. */
  primary: string;
  /** Sung lyrics, chips and badges; a light colour, ink text sits on it. */
  accent: string;
  /** Second colour: dots, warnings. */
  secondary: string;
  /** Quiet text. */
  muted: string;
  /**
   * The sung part of a lyric line: darker and stronger than the light accent,
   * so the wipe reads against the cream unsung text from across a room.
   */
  sung?: string;
  /**
   * What marks things on the console when the accent cannot: a white accent
   * would vanish on its white cards. Light, like the accent.
   */
  highlight?: string;
};

export type ThemeId = "kuma" | "christmas" | "newyear" | "ocean" | "sakura" | "neon" | "logo" | "custom";

export type ThemePreset = {
  id: Exclude<ThemeId, "logo" | "custom">;
  name: string;
  palette: Palette;
  /** Glyphs floating behind the idle screen. */
  decor: string[];
  /** The painted stage picture (KUMA only); other themes use a gradient. */
  stageImage?: boolean;
  /** Falling snow on the stage. */
  snow?: boolean;
};

export const KUMA_PALETTE: Palette = {
  bg: "#FDF6EC",
  ink: "#2A1010",
  stage: "#2A1010",
  onStage: "#FDF6EC",
  primary: "#C07B2A",
  accent: "#EEC65D",
    sung: "#F08C1A",
  secondary: "#C86858",
  muted: "#7A4838",
};

export const THEME_PRESETS: ThemePreset[] = [
  { id: "kuma", name: "KUMA", palette: KUMA_PALETTE, decor: ["♪", "♫", "♩", "♬"], stageImage: true },
  {
    id: "christmas",
    name: "คริสต์มาส",
    palette: {
      bg: "#F8FAF6",
      ink: "#14291C",
      stage: "#0E3B24",
      onStage: "#FFFFFF",
      primary: "#C8102E",
      accent: "#FFFFFF",
      sung: "#FF7A70",
      highlight: "#93D0A0",
      secondary: "#D9262E",
      muted: "#4D5D50",
    },
    decor: ["❄", "❅", "❆", "★"],
    snow: true,
  },
  {
    id: "newyear",
    name: "ปีใหม่",
    palette: {
      bg: "#FFF9EC",
      ink: "#1A1530",
      stage: "#0E1440",
      onStage: "#FFF6E0",
      primary: "#D49A00",
      accent: "#FFD166",
    sung: "#FF8A3D",
      secondary: "#EF476F",
      muted: "#5C5570",
    },
    decor: ["✦", "✧", "★", "✺"],
  },
  {
    id: "ocean",
    name: "ทะเล",
    palette: {
      bg: "#F1FAFB",
      ink: "#0B2A3A",
      stage: "#08283A",
      onStage: "#EFFBFD",
      primary: "#0E7C9A",
      accent: "#8BE6F2",
    sung: "#1FB5D6",
      secondary: "#F28C6B",
      muted: "#4E6E7A",
    },
    decor: ["♪", "〰", "♫", "○"],
  },
  {
    id: "sakura",
    name: "ซากุระ",
    palette: {
      bg: "#FFF5F7",
      ink: "#3A1E2B",
      stage: "#3A1E2B",
      onStage: "#FFF5F7",
      primary: "#D94F7A",
      accent: "#FFC2D4",
    sung: "#F2649A",
      secondary: "#8E6BBF",
      muted: "#8A6272",
    },
    decor: ["✿", "❀", "♪", "❁"],
  },
  {
    id: "neon",
    name: "ปาร์ตี้นีออน",
    palette: {
      bg: "#F6F2FF",
      ink: "#1A1033",
      stage: "#0D0820",
      onStage: "#F6F2FF",
      primary: "#8A2BE2",
      accent: "#FF7AE0",
    sung: "#E040FB",
      secondary: "#00C2E8",
      muted: "#6B5E8A",
    },
    decor: ["♫", "✦", "♪", "⚡"],
  },
];

/** What is stored: the chosen theme, the custom colours and the logo. */
export type ThemeSettings = {
  id: ThemeId;
  /** Four colours picked by hand; the rest is derived (`fromFourColours`). */
  custom: { bg: string; stage: string; accent: string; primary: string };
  /** The uploaded logo, a small PNG data URL, shown on the idle screen. */
  logo: string | null;
  /** Palette taken from the logo, kept so it is not recomputed on every load. */
  logoPalette: Palette | null;
};

export const DEFAULT_THEME: ThemeSettings = {
  id: "kuma",
  custom: { bg: "#FFF8F0", stage: "#1F1B3A", accent: "#FFD166", primary: "#E0605E" },
  logo: null,
  logoPalette: null,
};

const STORAGE_KEY = "theme.v1";
const HEX = /^#[0-9a-f]{6}$/i;

// ───────────── Colour maths (sRGB hex) ─────────────

type Rgb = [number, number, number];

function toRgb(hex: string): Rgb {
  const value = HEX.test(hex) ? hex : "#808080";
  return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)) as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("")}`;
}

/** `amount` of `b` mixed into `a`. */
export function mix(a: string, b: string, amount: number): string {
  const [x, y] = [toRgb(a), toRgb(b)];
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * amount) as Rgb);
}

const darken = (hex: string, amount: number) => mix(hex, "#000000", amount);

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

const alpha = (hex: string, opacity: number) => {
  const [r, g, b] = toRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

/** Pushes `hex` lighter or darker until it reads on `against` (contrast `min`). */
function readable(hex: string, against: string, min: number): string {
  let out = hex;
  const towards = luminance(against) > 0.4 ? "#000000" : "#FFFFFF";
  for (let step = 0; step < 10 && contrast(out, against) < min; step += 1) {
    out = mix(out, towards, 0.15);
  }
  return out;
}

// ───────────── Palettes ─────────────

/** A full palette from the four colours a host picks. */
export function fromFourColours(colours: ThemeSettings["custom"]): Palette {
  const bg = HEX.test(colours.bg) ? colours.bg : DEFAULT_THEME.custom.bg;
  const stage = HEX.test(colours.stage) ? colours.stage : DEFAULT_THEME.custom.stage;
  const primary = HEX.test(colours.primary) ? colours.primary : DEFAULT_THEME.custom.primary;
  const ink = readable(luminance(stage) < 0.2 ? stage : darken(primary, 0.75), bg, 10);
  // The accent carries ink text and is the sung-lyric colour on the stage.
  let accent = HEX.test(colours.accent) ? colours.accent : DEFAULT_THEME.custom.accent;
  accent = readable(accent, ink, 4.5);
  return {
    bg,
    ink,
    stage,
    onStage: luminance(stage) < 0.35 ? mix(bg, "#FFFFFF", 0.5) : ink,
    primary,
    accent,
    secondary: mix(primary, accent, 0.35),
    muted: readable(mix(ink, bg, 0.42), bg, 4.5),
  };
}

/**
 * The colours of a logo: the most common strong colour becomes the main
 * colour, the most different light one the accent. Near-white, near-black and
 * transparent pixels are ignored.
 */
export function paletteFromPixels(rgba: Uint8ClampedArray): Palette | null {
  const buckets = new Map<number, { count: number; sum: Rgb }>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const pixel: Rgb = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const max = Math.max(...pixel);
    const min = Math.min(...pixel);
    if (max > 245 && min > 230) continue;
    if (max < 25) continue;
    const key = ((pixel[0] >> 4) << 8) | ((pixel[1] >> 4) << 4) | (pixel[2] >> 4);
    const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
    bucket.count += 1;
    pixel.forEach((c, k) => (bucket.sum[k] += c));
    buckets.set(key, bucket);
  }
  const colours = [...buckets.values()]
    .map(({ count, sum }) => {
      const rgb = sum.map((c) => c / count) as Rgb;
      const saturation = (Math.max(...rgb) - Math.min(...rgb)) / 255;
      return { hex: toHex(rgb), count, saturation };
    })
    .sort((a, b) => b.count * (0.3 + b.saturation) - a.count * (0.3 + a.saturation));
  if (colours.length === 0) return null;
  const primary = colours[0].hex;
  // The accent: frequent, light enough and far from the main colour.
  const accentPick =
    colours.slice(1, 40).find((c) => luminance(c.hex) > 0.35 && contrast(c.hex, primary) > 1.6) ??
    colours.slice(1, 40).find((c) => contrast(c.hex, primary) > 1.6);
  const accent = accentPick ? accentPick.hex : mix(primary, "#FFFFFF", 0.6);
  return fromFourColours({
    bg: mix(primary, "#FFFFFF", 0.93),
    stage: luminance(primary) < 0.08 ? primary : darken(primary, 0.72),
    accent: luminance(accent) < 0.35 ? mix(accent, "#FFFFFF", 0.55) : accent,
    primary,
  });
}

/** The CSS variables App.css reads, for one palette. */
export function paletteToTokens(p: Palette): Record<string, string> {
  const highlight = p.highlight ?? p.accent;
  return {
    "--cream": p.bg,
    "--white": mix(p.bg, "#FFFFFF", 0.85),
    "--honey": mix(p.bg, highlight, 0.28),
    "--gold": highlight,
    "--stage-gold": p.accent,
    "--sung": p.sung ?? readable(mix(p.accent, p.primary, 0.45), p.stage, 4.5),
    "--bark": p.ink,
    "--cocoa": mix(p.ink, p.primary, 0.22),
    "--clay": readable(p.muted, mix(p.bg, "#FFFFFF", 0.85), 4.5),
    "--amber": p.primary,
    "--amber-deep": readable(darken(p.primary, 0.28), mix(p.bg, highlight, 0.28), 4.5),
    "--terra": p.secondary,
    "--terra-deep": darken(p.secondary, 0.22),
    "--line": mix(highlight, p.bg, 0.55),
    "--sand": mix(p.secondary, p.bg, 0.84),
    "--stage": p.stage,
    "--on-stage": p.onStage,
    "--faint": alpha(p.muted, 0.6),
    "--edge-soft-color": alpha(p.ink, 0.14),
    "--stage-panel": mix(p.stage, "#FFFFFF", 0.12),
    "--stage-panel-deep": darken(p.stage, 0.35),
  };
}

// ───────────── Storage and applying ─────────────

export function readThemeSettings(): ThemeSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<ThemeSettings> | null;
    if (!raw) return DEFAULT_THEME;
    const ids: ThemeId[] = [...THEME_PRESETS.map((t) => t.id), "logo", "custom"];
    return {
      id: ids.includes(raw.id as ThemeId) ? (raw.id as ThemeId) : "kuma",
      custom: { ...DEFAULT_THEME.custom, ...(raw.custom ?? {}) },
      logo: typeof raw.logo === "string" && raw.logo.startsWith("data:image/") ? raw.logo : null,
      logoPalette: raw.logoPalette ?? null,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveThemeSettings(settings: ThemeSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // A logo too large for storage: keep the colours, drop the picture.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, logo: null }));
  }
  window.dispatchEvent(new Event("kuma-theme"));
}

/** What the screens need from the current theme. */
export type ResolvedTheme = {
  id: ThemeId;
  palette: Palette;
  decor: string[];
  stageImage: boolean;
  snow: boolean;
  logo: string | null;
};

export function resolveTheme(settings: ThemeSettings): ResolvedTheme {
  const preset = THEME_PRESETS.find((t) => t.id === settings.id);
  if (preset) {
    return {
      id: preset.id,
      palette: preset.palette,
      decor: preset.decor,
      stageImage: !!preset.stageImage,
      snow: !!preset.snow,
      logo: settings.logo,
    };
  }
  const palette =
    settings.id === "logo" && settings.logoPalette ? settings.logoPalette : fromFourColours(settings.custom);
  return { id: settings.id, palette, decor: ["♪", "✦", "♫", "★"], stageImage: false, snow: false, logo: settings.logo };
}

export function applyTheme(theme: ResolvedTheme, root: HTMLElement = document.documentElement): void {
  // KUMA is what App.css already says: clear any overrides so it stays exact.
  const tokens = paletteToTokens(theme.palette);
  for (const [name, value] of Object.entries(tokens)) {
    if (theme.id === "kuma") root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
  // App.css shows the painted stage only for [data-theme="kuma"].
  root.dataset.theme = theme.stageImage ? "kuma" : theme.id;
}

/** The current theme, applied to the page and kept in step with other windows. */
export function useTheme(): ResolvedTheme {
  const [theme, setTheme] = useState(() => resolveTheme(readThemeSettings()));
  useEffect(() => {
    const refresh = () => setTheme(resolveTheme(readThemeSettings()));
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("kuma-theme", refresh);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("kuma-theme", refresh);
    };
  }, []);
  useEffect(() => applyTheme(theme), [theme]);
  return theme;
}

/** Shrinks an uploaded logo to at most 512 px and reads its colours. */
export async function loadLogo(file: File): Promise<{ logo: string; palette: Palette | null }> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("อ่านรูปไม่ได้"));
      element.src = url;
    });
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("อ่านรูปไม่ได้");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const logo = canvas.toDataURL("image/png");
    // Colours from a 64 px copy: enough, and fast.
    const small = document.createElement("canvas");
    small.width = 64;
    small.height = 64;
    const smallContext = small.getContext("2d");
    smallContext?.drawImage(image, 0, 0, 64, 64);
    const pixels = smallContext?.getImageData(0, 0, 64, 64).data;
    return { logo, palette: pixels ? paletteFromPixels(pixels) : null };
  } finally {
    URL.revokeObjectURL(url);
  }
}
