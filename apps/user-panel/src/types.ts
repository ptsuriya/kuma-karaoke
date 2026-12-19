export type MediaSource = 'midi' | 'youtube'

export interface QueueItem {
  request_id?: string
  title: string
  artist?: string
  media_source: MediaSource
  video_id?: string
  song_key?: string
  singer_name?: string
  pitch_adj?: number
}

export interface Snapshot {
  queue_version: number
  now_playing: QueueItem | null
  queue: QueueItem[]
}

/** One of this guest's own requests, from GET /guests/{guestId}/requests. */
export interface MyRequest {
  id: string
  status: string
  title: string
  artist?: string
  media_source: string
}

export interface MyRequests {
  limit: number
  /** Songs still waiting; at `limit` the guest must wait before asking again. */
  waiting: number
  nowPlayingRequestId: string | null
  requests: MyRequest[]
}

export type SongControl = 'pause' | 'resume' | 'guide_off' | 'guide_on' | 'end'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isMediaSource(value: unknown): value is MediaSource {
  return value === 'midi' || value === 'youtube'
}

export function parseQueueItem(value: unknown): QueueItem | null {
  if (!isObject(value)) return null
  if (typeof value.title !== 'string') return null
  if (!isMediaSource(value.media_source)) return null
  const item: QueueItem = {
    title: value.title,
    media_source: value.media_source,
  }
  if (typeof value.request_id === 'string') item.request_id = value.request_id
  if (typeof value.artist === 'string') item.artist = value.artist
  if (typeof value.video_id === 'string') item.video_id = value.video_id
  if (typeof value.song_key === 'string') item.song_key = value.song_key
  if (typeof value.singer_name === 'string') item.singer_name = value.singer_name
  if (typeof value.pitch_adj === 'number' && Number.isFinite(value.pitch_adj)) {
    item.pitch_adj = value.pitch_adj
  }
  return item
}

export function parseSnapshot(value: unknown): Snapshot | null {
  if (!isObject(value)) return null
  if (typeof value.queue_version !== 'number' || !Number.isFinite(value.queue_version)) {
    return null
  }
  if (!Array.isArray(value.queue)) return null
  const queue: QueueItem[] = []
  for (const entry of value.queue) {
    const item = parseQueueItem(entry)
    if (!item) return null
    queue.push(item)
  }
  let now_playing: QueueItem | null = null
  if (value.now_playing === null) {
    now_playing = null
  } else if (value.now_playing !== undefined) {
    now_playing = parseQueueItem(value.now_playing)
    if (!now_playing) return null
  }
  return { queue_version: value.queue_version, now_playing, queue }
}
