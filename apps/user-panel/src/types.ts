import { parseAvatar, type Avatar } from './avatars'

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
  /** The singer's avatar, added by the server from the request's extra.avatar. */
  avatar?: Avatar
}

export interface Snapshot {
  queue_version: number
  now_playing: QueueItem | null
  queue: QueueItem[]
  /** The desktop's current settings, for the tablet admin page (G7). */
  settings?: HostSettings | null
}

export interface ThemeColors {
  stage?: string
  on_stage?: string
  primary?: string
  accent?: string
  bg?: string
  ink?: string
}

/** What the desktop reports about itself; any value may be missing. */
export interface HostSettings {
  volume?: number
  vocal_cut?: number
  pitch?: number
  tempo?: number
  reverb?: number
  chorus?: number
  guide?: boolean
  paused?: boolean
  hold?: boolean
  drum_kit?: number | null
  eq_preset?: string
  theme?: string
  /** The TV's colours, so this page can match it. */
  theme_colors?: ThemeColors
  banner?: string
  source: 'midi' | 'youtube' | null
  eq_presets: string[]
  drum_kits: { program: number; name: string }[]
}

const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
const bool = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined)
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

export function parseHostSettings(value: unknown): HostSettings | null {
  if (!isObject(value)) return null
  const settings: HostSettings = {
    source: value.source === 'midi' || value.source === 'youtube' ? value.source : null,
    eq_presets: Array.isArray(value.eq_presets) ? value.eq_presets.filter((entry): entry is string => typeof entry === 'string') : [],
    drum_kits: Array.isArray(value.drum_kits)
      ? value.drum_kits.filter(
          (kit): kit is { program: number; name: string } =>
            isObject(kit) && typeof kit.program === 'number' && typeof kit.name === 'string',
        )
      : [],
  }
  for (const key of ['volume', 'vocal_cut', 'pitch', 'tempo', 'reverb', 'chorus'] as const) {
    const n = num(value[key])
    if (n !== undefined) settings[key] = n
  }
  for (const key of ['guide', 'paused', 'hold'] as const) {
    const b = bool(value[key])
    if (b !== undefined) settings[key] = b
  }
  for (const key of ['eq_preset', 'theme', 'banner'] as const) {
    const s = str(value[key])
    if (s !== undefined) settings[key] = s
  }
  if (value.drum_kit === null || num(value.drum_kit) !== undefined) settings.drum_kit = value.drum_kit as number | null
  if (isObject(value.theme_colors)) {
    const colours: ThemeColors = {}
    for (const name of ['stage', 'on_stage', 'primary', 'accent', 'bg', 'ink'] as const) {
      const hex = value.theme_colors[name]
      if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) colours[name] = hex
    }
    if (Object.keys(colours).length > 0) settings.theme_colors = colours
  }
  return settings
}

/** One of this guest's own requests, from GET /guests/{guestId}/requests. */
export interface MyRequest {
  id: string
  status: string
  title: string
  artist?: string
  media_source: string
  singer_name?: string
  pitch_adj?: number
  avatar?: Avatar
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
  // A bad avatar never drops the item: it just shows the plain default.
  const avatar = parseAvatar(value.avatar)
  if (avatar) item.avatar = avatar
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
  const settings = parseHostSettings(value.settings)
  return { queue_version: value.queue_version, now_playing, queue, ...(settings ? { settings } : {}) }
}
