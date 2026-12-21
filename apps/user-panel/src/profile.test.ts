import { beforeEach, describe, expect, it } from 'vitest'
import { AVATAR_PHOTO_MAX, MYSTERY_NAME } from './avatars'
import { centerSquare, fitUnder, loadOtherSinger, loadProfile, saveOtherSinger, saveProfile, singerFor } from './profile'

const me = { name: 'โบว์', avatar: { kind: 'preset', id: 'bear' } as const }

describe('singerFor (the ส่งไมค์ให้ payload)', () => {
  it('sends the profile for ฉันเอง', () => {
    expect(singerFor('self', me, { name: 'x', avatar: { kind: 'preset', id: 'cat' } })).toEqual({
      singerName: 'โบว์',
      avatar: { kind: 'preset', id: 'bear' },
    })
  })

  it('sends the typed name and picked avatar for คนอื่น', () => {
    const photo = { kind: 'photo', data: 'data:image/jpeg;base64,AAAA' } as const
    expect(singerFor('other', me, { name: '  พี่หมี ', avatar: photo })).toEqual({ singerName: 'พี่หมี', avatar: photo })
  })

  it('needs a name for คนอื่น, and a profile for ฉันเอง', () => {
    expect(singerFor('other', me, { name: '   ', avatar: { kind: 'preset', id: 'cat' } })).toBeNull()
    expect(singerFor('self', null, { name: 'x', avatar: { kind: 'preset', id: 'cat' } })).toBeNull()
  })

  it('sends "????" and the mystery silhouette for ไม่ระบุ', () => {
    expect(singerFor('mystery', me, { name: 'x', avatar: { kind: 'preset', id: 'cat' } })).toEqual({
      singerName: MYSTERY_NAME,
      avatar: { kind: 'mystery' },
    })
  })
})

describe('photo size guard', () => {
  it('lowers quality until the data URL fits', () => {
    const tried: number[] = []
    const out = fitUnder(100, (q) => {
      tried.push(q)
      return 'x'.repeat(Math.round(q * 200))
    })
    expect(out!.length).toBeLessThanOrEqual(100)
    expect(tried[0]).toBeGreaterThan(tried[tried.length - 1])
  })

  it('gives up when even the lowest quality is too big', () => {
    expect(fitUnder(AVATAR_PHOTO_MAX, () => 'x'.repeat(AVATAR_PHOTO_MAX + 1))).toBeNull()
  })

  it('crops the centred square', () => {
    expect(centerSquare(400, 300)).toEqual({ sx: 50, sy: 0, side: 300 })
    expect(centerSquare(300, 500)).toEqual({ sx: 0, sy: 100, side: 300 })
  })
})

describe('profile storage', () => {
  beforeEach(() => localStorage.clear())

  it('has no profile on a first visit', () => {
    expect(loadProfile()).toBeNull()
  })

  it('keeps an existing guest name and gives them a preset', () => {
    localStorage.setItem('kuma.singerName', 'นัท')
    const profile = loadProfile()
    expect(profile?.name).toBe('นัท')
    expect(profile?.avatar.kind).toBe('preset')
    // Saved, so the same animal comes back.
    expect(loadProfile()).toEqual(profile)
  })

  it('round-trips the profile and the last other singer', () => {
    saveProfile(me)
    expect(loadProfile()).toEqual(me)
    expect(localStorage.getItem('kuma.singerName')).toBe('โบว์')
    saveOtherSinger({ name: 'พี่หมี', avatar: { kind: 'preset', id: 'fox' } })
    expect(loadOtherSinger()).toEqual({ name: 'พี่หมี', avatar: { kind: 'preset', id: 'fox' } })
  })

  it('ignores a broken saved profile', () => {
    localStorage.setItem('kuma.profile', JSON.stringify({ name: 'x', avatar: { kind: 'photo', data: 'nope' } }))
    expect(loadProfile()).toBeNull()
  })
})
