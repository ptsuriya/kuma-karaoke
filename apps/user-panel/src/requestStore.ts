import { parseAvatar, type Avatar } from './avatars'
import { createIdempotencyKey } from './idempotency'

const SINGER_NAME_KEY = 'kuma.singerName'
const SUBMITTED_KEYS_KEY = 'kuma.submittedKeys'
const PENDING_ATTEMPT_KEY = 'kuma.pendingAttempt'
const GUEST_ID_KEY = 'kuma.guestId'

export interface PendingAttempt {
  idempotencyKey: string
  singerName: string
  mediaSource: 'midi' | 'youtube'
  songId: string
  title: string
  artist?: string
  videoId?: string
  pitchAdj: number
  /** Kept so a retry after a reload sends the same avatar. */
  avatar?: Avatar
}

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
    // ignore storage failures (private mode/quota)
  }
}

function safeRemove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

/**
 * This phone's guest id, made once and kept. The backend counts requests
 * against it and only lets this id cancel or control its own songs (G5).
 */
export function loadGuestId(): string {
  const stored = safeGet(GUEST_ID_KEY)
  if (stored && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stored)) return stored
  const id = createIdempotencyKey()
  safeSet(GUEST_ID_KEY, id)
  return id
}

export function loadSingerName(): string {
  return safeGet(SINGER_NAME_KEY) ?? ''
}

export function saveSingerName(name: string): void {
  safeSet(SINGER_NAME_KEY, name)
}

export function loadSubmittedKeys(): string[] {
  const raw = safeGet(SUBMITTED_KEYS_KEY)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((v): v is string => typeof v === 'string')
  } catch {
    return []
  }
}

export function rememberSubmittedKey(key: string): string[] {
  const keys = loadSubmittedKeys()
  if (!keys.includes(key)) keys.unshift(key)
  const trimmed = keys.slice(0, 50)
  safeSet(SUBMITTED_KEYS_KEY, JSON.stringify(trimmed))
  return trimmed
}

export function loadPendingAttempt(): PendingAttempt | null {
  const raw = safeGet(PENDING_ATTEMPT_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const rec = parsed as Record<string, unknown>
    if (typeof rec.idempotencyKey !== 'string') return null
    if (typeof rec.singerName !== 'string') return null
    if (rec.mediaSource !== 'midi' && rec.mediaSource !== 'youtube') return null
    if (typeof rec.songId !== 'string' || typeof rec.title !== 'string') return null
    if (typeof rec.pitchAdj !== 'number') return null
    const attempt: PendingAttempt = {
      idempotencyKey: rec.idempotencyKey,
      singerName: rec.singerName,
      mediaSource: rec.mediaSource,
      songId: rec.songId,
      title: rec.title,
      pitchAdj: rec.pitchAdj,
    }
    if (typeof rec.artist === 'string') attempt.artist = rec.artist
    if (typeof rec.videoId === 'string') attempt.videoId = rec.videoId
    const avatar = parseAvatar(rec.avatar)
    if (avatar) attempt.avatar = avatar
    return attempt
  } catch {
    return null
  }
}

export function savePendingAttempt(attempt: PendingAttempt): void {
  safeSet(PENDING_ATTEMPT_KEY, JSON.stringify(attempt))
}

export function clearPendingAttempt(): void {
  safeRemove(PENDING_ATTEMPT_KEY)
}
