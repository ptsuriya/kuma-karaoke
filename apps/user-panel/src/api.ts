import { parseSnapshot, type Snapshot } from './types'
import type { SessionRequest } from './types'

export async function fetchSnapshot(code: string, signal?: AbortSignal): Promise<Snapshot> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/snapshot`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new Error(`snapshot ${res.status}`)
  }
  const data: unknown = await res.json()
  const parsed = parseSnapshot(data)
  if (!parsed) {
    throw new Error('invalid snapshot')
  }
  return parsed
}

export interface LibraryItem {
  song_id: string
  title: string
  artist?: string
}

function parseLibraryItem(value: unknown): LibraryItem | null {
  if (typeof value !== 'object' || value === null) return null
  const rec = value as Record<string, unknown>
  if (typeof rec.song_id !== 'string' || typeof rec.title !== 'string') return null
  const item: LibraryItem = { song_id: rec.song_id, title: rec.title }
  if (typeof rec.artist === 'string') item.artist = rec.artist
  return item
}

export async function fetchLibrary(
  code: string,
  q: string,
  signal?: AbortSignal,
): Promise<LibraryItem[]> {
  const params = new URLSearchParams({ q, limit: '30' })
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(code)}/library?${params.toString()}`,
    { headers: { Accept: 'application/json' }, signal },
  )
  if (!res.ok) throw new Error(`library ${res.status}`)
  const data: unknown = await res.json()
  if (!Array.isArray(data)) throw new Error('invalid library')
  const items: LibraryItem[] = []
  for (const entry of data) {
    const parsed = parseLibraryItem(entry)
    if (parsed) items.push(parsed)
  }
  return items
}

export interface SubmitRequestInput {
  code: string
  idempotencyKey: string
  singerName: string
  mediaSource: 'midi' | 'youtube'
  songId: string
  title: string
  artist?: string
  videoId?: string
  pitchAdj: number
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function submitRequest(input: SubmitRequestInput): Promise<void> {
  const body: Record<string, unknown> = {
    idempotency_key: input.idempotencyKey,
    singer_name: input.singerName,
    media_source: input.mediaSource,
    song_id: input.songId,
    title: input.title,
    pitch_adj: input.pitchAdj,
  }
  if (input.artist) body.artist = input.artist
  if (input.videoId) body.video_id = input.videoId

  const res = await fetch(`/api/sessions/${encodeURIComponent(input.code)}/requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 200 || res.status === 201) return
  throw new ApiError(res.status, `request ${res.status}`)
}

function parseSessionRequest(value: unknown): SessionRequest | null {
  if (typeof value !== 'object' || value === null) return null
  const rec = value as Record<string, unknown>
  if (typeof rec.idempotency_key !== 'string') return null
  if (typeof rec.status !== 'string') return null
  if (typeof rec.title !== 'string') return null
  if (rec.media_source !== 'midi' && rec.media_source !== 'youtube') return null
  const out: SessionRequest = {
    idempotency_key: rec.idempotency_key,
    status: rec.status,
    title: rec.title,
    media_source: rec.media_source,
  }
  if (typeof rec.artist === 'string') out.artist = rec.artist
  if (typeof rec.singer_name === 'string') out.singer_name = rec.singer_name
  if (typeof rec.pitch_adj === 'number' && Number.isFinite(rec.pitch_adj)) out.pitch_adj = rec.pitch_adj
  return out
}

export async function fetchRequests(code: string, signal?: AbortSignal): Promise<SessionRequest[]> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/requests`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) throw new Error(`requests ${res.status}`)
  const data: unknown = await res.json()
  if (!Array.isArray(data)) throw new Error('invalid requests')
  const items: SessionRequest[] = []
  for (const entry of data) {
    const parsed = parseSessionRequest(entry)
    if (parsed) items.push(parsed)
  }
  return items
}
