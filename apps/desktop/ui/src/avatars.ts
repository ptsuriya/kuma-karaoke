// Singer avatars. A request carries one in extra.avatar; the desktop app draws
// it on the "next singer" screen between songs. Keep this list in step with
// apps/user-panel/src/avatars.ts: the ids travel between the two apps.

import { parseLook, type CharacterLook } from "./character";

export type Avatar =
  | { kind: "preset"; id: string }
  /** A small square JPEG the phone made from the guest's own photo. */
  | { kind: "photo"; data: string }
  /** The singer was not named: a black silhouette called "????". */
  | { kind: "mystery" }
  /** A character they built (character.ts): a full figure on the stage, its head elsewhere. */
  | { kind: "character"; look: CharacterLook };

export type AvatarPreset = { id: string; emoji: string; color: string; label: string };

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: "bear", emoji: "🐻", color: "#c8834a", label: "หมี" },
  { id: "panda", emoji: "🐼", color: "#5a6170", label: "แพนด้า" },
  { id: "cat", emoji: "🐱", color: "#e9a23b", label: "แมว" },
  { id: "dog", emoji: "🐶", color: "#b5764f", label: "หมา" },
  { id: "fox", emoji: "🦊", color: "#e2642c", label: "จิ้งจอก" },
  { id: "tiger", emoji: "🐯", color: "#f0a020", label: "เสือ" },
  { id: "rabbit", emoji: "🐰", color: "#e58fb0", label: "กระต่าย" },
  { id: "frog", emoji: "🐸", color: "#59a84b", label: "กบ" },
  { id: "penguin", emoji: "🐧", color: "#3b6ea8", label: "เพนกวิน" },
  { id: "octopus", emoji: "🐙", color: "#c0508a", label: "ปลาหมึก" },
  { id: "unicorn", emoji: "🦄", color: "#9a6ee0", label: "ยูนิคอร์น" },
  { id: "dragon", emoji: "🐲", color: "#2f9a78", label: "มังกร" },
];

export const MYSTERY_NAME = "????";

/** Longest photo data URL a request may carry (about 45 KB of JPEG). */
export const AVATAR_PHOTO_MAX = 60_000;

export function presetById(id: string): AvatarPreset | undefined {
  return AVATAR_PRESETS.find((preset) => preset.id === id);
}

/** Reads an avatar from untrusted JSON; anything unknown becomes null. */
export function parseAvatar(value: unknown): Avatar | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.kind === "mystery") return { kind: "mystery" };
  if (v.kind === "character") {
    const look = parseLook(v.look);
    return look ? { kind: "character", look } : null;
  }
  if (v.kind === "preset" && typeof v.id === "string" && presetById(v.id)) return { kind: "preset", id: v.id };
  if (
    v.kind === "photo" &&
    typeof v.data === "string" &&
    v.data.length <= AVATAR_PHOTO_MAX &&
    /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(v.data)
  ) {
    return { kind: "photo", data: v.data };
  }
  return null;
}
