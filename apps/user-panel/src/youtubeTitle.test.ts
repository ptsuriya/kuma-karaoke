import { afterEach, describe, expect, it, vi } from 'vitest'
import { youtubeTitle } from './youtubeTitle'

afterEach(() => vi.unstubAllGlobals())

describe('youtubeTitle', () => {
  it('asks once and remembers the title', async () => {
    const fn = vi.fn(async () => new Response(JSON.stringify({ title: ' เพลง ก ' })))
    vi.stubGlobal('fetch', fn)
    expect(await youtubeTitle('aaaaaaaaaaa')).toBe('เพลง ก')
    expect(await youtubeTitle('aaaaaaaaaaa')).toBe('เพลง ก')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('gives null for a private clip or a lost connection, and asks again later', async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'มาแล้ว' })))
    vi.stubGlobal('fetch', fn)
    expect(await youtubeTitle('bbbbbbbbbbb')).toBeNull()
    expect(await youtubeTitle('bbbbbbbbbbb')).toBeNull()
    expect(await youtubeTitle('bbbbbbbbbbb')).toBe('มาแล้ว')
  })
})
