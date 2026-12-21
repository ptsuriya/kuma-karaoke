import { describe, expect, it } from 'vitest'
import { parseQueueItem, parseSnapshot } from './types'

describe('parseSnapshot', () => {
  it('parses a valid snapshot response', () => {
    const parsed = parseSnapshot({
      queue_version: 7,
      now_playing: {
        request_id: 'r1',
        title: 'เพลงไทย',
        artist: 'ศิลปิน',
        media_source: 'midi',
        song_key: 'Am',
        singer_name: 'เมย์',
        pitch_adj: -2,
      },
      queue: [
        {
          title: 'YouTube Song',
          media_source: 'youtube',
          video_id: 'dQw4w9WgXcQ',
          singer_name: 'บีม',
        },
      ],
    })

    expect(parsed).not.toBeNull()
    expect(parsed?.queue_version).toBe(7)
    expect(parsed?.now_playing?.title).toBe('เพลงไทย')
    expect(parsed?.queue).toHaveLength(1)
    expect(parsed?.queue[0].video_id).toBe('dQw4w9WgXcQ')
  })

  it('accepts null now_playing', () => {
    const parsed = parseSnapshot({ queue_version: 0, now_playing: null, queue: [] })
    expect(parsed).toEqual({ queue_version: 0, now_playing: null, queue: [] })
  })

  it('rejects invalid shapes', () => {
    expect(parseSnapshot(null)).toBeNull()
    expect(parseSnapshot({})).toBeNull()
    expect(parseSnapshot({ queue_version: '1', now_playing: null, queue: [] })).toBeNull()
    expect(parseSnapshot({ queue_version: 1, now_playing: null, queue: [{}] })).toBeNull()
    expect(
      parseSnapshot({
        queue_version: 1,
        now_playing: { title: 'x', media_source: 'mp3' },
        queue: [],
      }),
    ).toBeNull()
  })
})

describe('parseQueueItem', () => {
  it('requires title and valid media_source', () => {
    expect(parseQueueItem({ title: 'A', media_source: 'midi' })).toEqual({
      title: 'A',
      media_source: 'midi',
    })
    expect(parseQueueItem({ title: 'A', media_source: 'wav' })).toBeNull()
  })
})

describe('parseHostSettings', () => {
  it('keeps known values and drops the rest', () => {
    const parsed = parseSnapshot({
      queue_version: 1,
      now_playing: null,
      queue: [],
      settings: {
        volume: 70,
        pitch: -2,
        guide: true,
        theme: 'christmas',
        drum_kit: null,
        source: 'midi',
        secret: 'x',
        eq_presets: ['ปกติ', 3],
        drum_kits: [{ program: 0, name: 'ลูกทุ่ง' }, { name: 'bad' }],
      },
    })
    expect(parsed?.settings).toEqual({
      volume: 70,
      pitch: -2,
      guide: true,
      theme: 'christmas',
      drum_kit: null,
      source: 'midi',
      eq_presets: ['ปกติ'],
      drum_kits: [{ program: 0, name: 'ลูกทุ่ง' }],
    })
  })

  it('leaves settings out when an older desktop sends none', () => {
    expect(parseSnapshot({ queue_version: 0, now_playing: null, queue: [] })).not.toHaveProperty('settings')
  })

  it('reads a singer avatar, and keeps the item when the avatar is bad', () => {
    const base = { title: 'x', media_source: 'midi' }
    expect(parseQueueItem({ ...base, avatar: { kind: 'preset', id: 'bear' } })?.avatar).toEqual({ kind: 'preset', id: 'bear' })
    const bad = parseQueueItem({ ...base, avatar: { kind: 'photo', data: 'javascript:alert(1)' } })
    expect(bad).not.toBeNull()
    expect(bad).not.toHaveProperty('avatar')
  })
})
