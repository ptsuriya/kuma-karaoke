import { parseAvatar, type Avatar } from './avatars'
import { parseSnapshot, type Snapshot } from './types'
import type { MyRequest, MyRequests, SongControl } from './types'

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
  // The backend answers { items: [...] }; a bare array is accepted too.
  const list = Array.isArray(data)
    ? data
    : Array.isArray((data as { items?: unknown } | null)?.items)
      ? (data as { items: unknown[] }).items
      : null
  if (list === null) throw new Error('invalid library')
  const items: LibraryItem[] = []
  for (const entry of list) {
    const parsed = parseLibraryItem(entry)
    if (parsed) items.push(parsed)
  }
  return items
}

export interface SubmitRequestInput {
  code: string
  idempotencyKey: string
  guestId: string
  singerName: string
  mediaSource: 'midi' | 'youtube'
  songId: string
  title: string
  artist?: string
  videoId?: string
  pitchAdj: number
  /** Sent as extra.avatar; the TV shows it on the "next singer" screen. */
  avatar?: Avatar
}

export class ApiError extends Error {
  status: number
  /** The server's own (Thai) message, when it sent one, e.g. the request limit. */
  serverMessage?: string
  constructor(status: number, message: string, serverMessage?: string) {
    super(message)
    this.status = status
    this.serverMessage = serverMessage
  }
}

async function failure(res: Response, what: string): Promise<ApiError> {
  let serverMessage: string | undefined
  try {
    const data = (await res.json()) as { message?: unknown }
    if (typeof data?.message === 'string') serverMessage = data.message
  } catch {
    // no JSON body
  }
  return new ApiError(res.status, `${what} ${res.status}`, serverMessage)
}

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' }

export async function submitRequest(input: SubmitRequestInput): Promise<void> {
  const extra: Record<string, unknown> = { title: input.title }
  if (input.artist) extra.artist = input.artist
  if (input.videoId) extra.video_id = input.videoId
  if (input.avatar) extra.avatar = input.avatar
  const body: Record<string, unknown> = {
    idempotency_key: input.idempotencyKey,
    guest_id: input.guestId,
    singer_name: input.singerName,
    media_source: input.mediaSource,
    song_id: input.songId,
    title: input.title,
    pitch_adj: input.pitchAdj,
    tempo_adj: 1,
    extra,
  }
  if (input.artist) body.artist = input.artist
  if (input.videoId) body.video_id = input.videoId

  const res = await fetch(`/api/sessions/${encodeURIComponent(input.code)}/requests`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  })
  if (res.status === 200 || res.status === 201) return
  throw await failure(res, 'request')
}

function parseMyRequest(value: unknown): MyRequest | null {
  if (typeof value !== 'object' || value === null) return null
  const rec = value as Record<string, unknown>
  if (typeof rec.id !== 'string' || typeof rec.status !== 'string') return null
  const extra = typeof rec.extra === 'object' && rec.extra !== null ? (rec.extra as Record<string, unknown>) : {}
  const songId = typeof rec.song_id === 'string' ? rec.song_id : ''
  const out: MyRequest = {
    id: rec.id,
    status: rec.status,
    title: typeof extra.title === 'string' && extra.title ? extra.title : songId,
    media_source: typeof rec.media_source === 'string' ? rec.media_source : 'midi',
  }
  if (typeof extra.artist === 'string' && extra.artist) out.artist = extra.artist
  if (typeof rec.singer_name === 'string' && rec.singer_name) out.singer_name = rec.singer_name
  if (typeof rec.pitch_adj === 'number') out.pitch_adj = rec.pitch_adj
  const avatar = parseAvatar(extra.avatar)
  if (avatar) out.avatar = avatar
  return out
}

export function parseMyRequests(value: unknown): MyRequests | null {
  if (typeof value !== 'object' || value === null) return null
  const rec = value as Record<string, unknown>
  if (typeof rec.limit !== 'number' || typeof rec.waiting !== 'number' || !Array.isArray(rec.requests)) {
    return null
  }
  const requests: MyRequest[] = []
  for (const entry of rec.requests) {
    const parsed = parseMyRequest(entry)
    if (parsed) requests.push(parsed)
  }
  return {
    limit: rec.limit,
    waiting: rec.waiting,
    nowPlayingRequestId: typeof rec.now_playing_request_id === 'string' ? rec.now_playing_request_id : null,
    requests,
  }
}

/** This guest's own requests, the limit, and which one (if any) is playing. */
export async function fetchMyRequests(code: string, guestId: string, signal?: AbortSignal): Promise<MyRequests> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(code)}/guests/${encodeURIComponent(guestId)}/requests`,
    { headers: { Accept: 'application/json' }, signal },
  )
  if (!res.ok) throw new Error(`my requests ${res.status}`)
  const parsed = parseMyRequests(await res.json())
  if (!parsed) throw new Error('invalid my requests')
  return parsed
}

export async function cancelMyRequest(code: string, requestId: string, guestId: string): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(code)}/requests/${encodeURIComponent(requestId)}/cancel`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ guest_id: guestId }) },
  )
  if (res.ok) return
  throw await failure(res, 'cancel')
}

/** Pause, resume, guide melody or end, only while this guest's song is playing. */
export async function controlMySong(
  code: string,
  requestId: string,
  guestId: string,
  action: SongControl,
): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(code)}/requests/${encodeURIComponent(requestId)}/control`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ guest_id: guestId, action }) },
  )
  if (res.ok) return
  throw await failure(res, 'control')
}

/** The key (-6 to 6) of this guest's own song, waiting or playing. */
export async function setMySongKey(code: string, requestId: string, guestId: string, value: number): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(code)}/requests/${encodeURIComponent(requestId)}/control`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ guest_id: guestId, action: 'key', value }) },
  )
  if (res.ok) return
  throw await failure(res, 'key')
}

export interface YoutubeResult {
  video_id: string
  title: string
  channel_title: string
  thumbnail_url: string | null
}

/** YouTube's API sends titles HTML-escaped (&#39;, &amp;); show them as text. */
function unescapeHtml(text: string): string {
  if (typeof DOMParser === 'undefined') return text
  return new DOMParser().parseFromString(text, 'text/html').documentElement.textContent ?? text
}

/** Searches YouTube through the server, which holds the API key and the quota. */
export async function searchYoutube(
  code: string,
  q: string,
  mode: 'directory' | 'live' | 'auto' = 'auto',
  signal?: AbortSignal,
): Promise<YoutubeResult[]> {
  // directory: imported karaoke channels only (free); live: all of YouTube.
  const params = new URLSearchParams({ q })
  if (mode === 'directory') params.set('directory_only', '1')
  if (mode === 'live') params.set('live', '1')
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/youtube-search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  let data: { items?: unknown; message?: unknown } = {}
  try {
    data = (await res.json()) as typeof data
  } catch {
    // no JSON body
  }
  if (!res.ok || !Array.isArray(data.items)) {
    throw new ApiError(res.status, `youtube ${res.status}`, typeof data.message === 'string' ? data.message : undefined)
  }
  return data.items.flatMap((entry) => {
    const rec = entry as Record<string, unknown>
    if (typeof rec?.video_id !== 'string' || typeof rec.title !== 'string') return []
    return [
      {
        video_id: rec.video_id,
        title: unescapeHtml(rec.title),
        channel_title: typeof rec.channel_title === 'string' ? unescapeHtml(rec.channel_title) : '',
        thumbnail_url: typeof rec.thumbnail_url === 'string' ? rec.thumbnail_url : null,
      },
    ]
  })
}
