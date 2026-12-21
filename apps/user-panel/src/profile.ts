// The guest's singer profile (name + avatar) and the "ส่งไมค์ให้" choice on
// the request form. Pure helpers here; the canvas photo code is kept thin so
// the size guard can be tested without a real canvas.
import { AVATAR_PHOTO_MAX, AVATAR_PRESETS, MYSTERY_NAME, parseAvatar, type Avatar } from './avatars'
import { loadSingerName, saveSingerName } from './requestStore'

export interface Profile {
  name: string
  avatar: Avatar
}

/** Who gets the mic: the guest, someone they name, or nobody in particular. */
export type MicChoice = 'self' | 'other' | 'mystery'

export const NAME_MAX = 60

const PROFILE_KEY = 'kuma.profile'
const OTHER_SINGER_KEY = 'kuma.otherSinger'

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // private mode/quota: the profile just lasts this visit
  }
}

function parseProfile(raw: string | null): Profile | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as { name?: unknown; avatar?: unknown }
    const name = typeof value?.name === 'string' ? value.name.trim().slice(0, NAME_MAX) : ''
    const avatar = parseAvatar(value?.avatar)
    if (!name || !avatar || avatar.kind === 'mystery') return null
    return { name, avatar }
  } catch {
    return null
  }
}

/** A stable preset for a name, so a returning guest gets the same animal. */
export function defaultPresetFor(name: string): Avatar {
  let hash = 0
  for (const ch of name) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return { kind: 'preset', id: AVATAR_PRESETS[hash % AVATAR_PRESETS.length].id }
}

/**
 * The saved profile, or null when the guest has none yet. Guests from before
 * profiles (only kuma.singerName saved) keep their name and get a preset, so
 * they are not stopped by the welcome step.
 */
export function loadProfile(): Profile | null {
  const saved = parseProfile(safeGet(PROFILE_KEY))
  if (saved) return saved
  const legacy = loadSingerName().trim().slice(0, NAME_MAX)
  if (!legacy) return null
  const migrated: Profile = { name: legacy, avatar: defaultPresetFor(legacy) }
  saveProfile(migrated)
  return migrated
}

export function saveProfile(profile: Profile): void {
  safeSet(PROFILE_KEY, JSON.stringify(profile))
  // Kept in step for anything still reading the old key.
  saveSingerName(profile.name)
}

/** The last "คนอื่น" singer, offered again on the next request. */
export function loadOtherSinger(): Profile | null {
  return parseProfile(safeGet(OTHER_SINGER_KEY))
}

export function saveOtherSinger(other: Profile): void {
  safeSet(OTHER_SINGER_KEY, JSON.stringify(other))
}

/**
 * What a request sends for the chosen singer: singer_name and extra.avatar.
 * Null when the choice needs a name that is missing.
 */
export function singerFor(
  choice: MicChoice,
  profile: Profile | null,
  other: { name: string; avatar: Avatar },
): { singerName: string; avatar: Avatar } | null {
  if (choice === 'mystery') return { singerName: MYSTERY_NAME, avatar: { kind: 'mystery' } }
  if (choice === 'self') {
    return profile ? { singerName: profile.name, avatar: profile.avatar } : null
  }
  const name = other.name.trim().slice(0, NAME_MAX)
  return name ? { singerName: name, avatar: other.avatar } : null
}

const QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25]

/** The first encoding (best quality first) that fits in `max` chars, or null. */
export function fitUnder(max: number, encode: (quality: number) => string): string | null {
  for (const quality of QUALITIES) {
    const data = encode(quality)
    if (data.length <= max) return data
  }
  return null
}

export const PHOTO_SIZE = 160

/** Where to cut the largest centred square out of a w×h picture. */
export function centerSquare(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.min(width, height)
  return { sx: Math.round((width - side) / 2), sy: Math.round((height - side) / 2), side }
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file)
    return { source: bitmap, width: bitmap.width, height: bitmap.height }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return { source: img, width: img.naturalWidth, height: img.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The guest's photo as a small square JPEG avatar, or null if it can't be made. */
export async function photoAvatarFromFile(file: Blob): Promise<Avatar | null> {
  const { source, width, height } = await decode(file)
  if (!width || !height) return null
  const canvas = document.createElement('canvas')
  canvas.width = PHOTO_SIZE
  canvas.height = PHOTO_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const { sx, sy, side } = centerSquare(width, height)
  ctx.drawImage(source, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE)
  const data = fitUnder(AVATAR_PHOTO_MAX, (quality) => canvas.toDataURL('image/jpeg', quality))
  return data ? parseAvatar({ kind: 'photo', data }) : null
}

/** Starting point for "คนอื่น": the last one used, else a fresh animal. */
export function initialOther(saved: Profile | null, profile: Profile | null): { name: string; avatar: Avatar } {
  if (saved) return saved
  const avatar = defaultPresetFor(profile ? `${profile.name}-friend` : 'friend')
  return { name: '', avatar }
}
