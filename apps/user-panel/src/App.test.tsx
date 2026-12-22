import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  })
}

function makeFetchMock(overrides?: {
  library?: unknown[]
  mine?: unknown
  postStatus?: number
  postBody?: unknown
}) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    if (url.includes('/snapshot')) {
      return jsonResponse({
        queue_version: 1,
        now_playing: {
          request_id: 'np1',
          title: 'ที่รัก',
          artist: 'ศิลปิน ก',
          media_source: 'midi',
          song_key: 'Cm',
          singer_name: 'โบว์',
        },
        queue: [
          {
            request_id: 'q1',
            title: 'เพลงยูทูบ',
            media_source: 'youtube',
            video_id: 'dQw4w9WgXcQ',
            singer_name: 'นัท',
            avatar: { kind: 'mystery' },
          },
        ],
      })
    }
    if (url.includes('/youtube-search')) {
      return jsonResponse({
        items: [{ video_id: 'abcdefghijk', title: 'Tom &amp; Jerry&#39;s song', channel_title: 'ช่อง', thumbnail_url: null }],
      })
    }
    if (url.includes('/library')) {
      return jsonResponse({ items: overrides?.library ?? [] })
    }
    if (url.includes('/guests/')) {
      return jsonResponse(
        overrides?.mine ?? { limit: 3, waiting: 0, now_playing_request_id: null, requests: [] },
      )
    }
    if (url.match(/\/requests\/[^/]+\/(cancel|control)$/) && init?.method === 'POST') {
      return jsonResponse({}, 200)
    }
    if (url.includes('/requests') && init?.method === 'POST') {
      return jsonResponse(overrides?.postBody ?? {}, overrides?.postStatus ?? 201)
    }
    return jsonResponse({}, 404)
  })
  return { fn, calls }
}

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '#/j/ROOM1'
    localStorage.clear()
    localStorage.setItem('kuma.profile', JSON.stringify({ name: 'โบว์', avatar: { kind: 'preset', id: 'bear' } }))
    vi.restoreAllMocks()
    window.confirm = () => true
  })

  afterEach(() => {
    cleanup()
  })

  it('renders now playing and queue from snapshot', async () => {
    const { fn } = makeFetchMock()
    vi.stubGlobal('fetch', fn)

    render(<App />)

    expect(await screen.findByText('ขอเพลง', { selector: 'h1' })).toBeInTheDocument()
    expect(await screen.findByText('ที่รัก')).toBeInTheDocument()
    expect(screen.getByText('เพลงยูทูบ')).toBeInTheDocument()
    expect(screen.getByText('รหัสห้อง: ROOM1')).toBeInTheDocument()
    expect(screen.getByText('กำลังเล่น')).toBeInTheDocument()
  })

  it('asks for the room code when the link has none, and joins with it', async () => {
    window.location.hash = '#/bad'
    vi.stubGlobal('fetch', vi.fn())
    render(<App />)
    const input = await screen.findByPlaceholderText('เช่น N9H2LT')
    fireEvent.change(input, { target: { value: ' ab12cd ' } })
    fireEvent.click(screen.getByRole('button', { name: 'เข้าห้อง' }))
    expect(window.location.hash).toBe('#/j/AB12CD')
  })

  it('shows pitch control for MIDI pick and submits with idempotency key', async () => {
    const { fn, calls } = makeFetchMock({
      library: [{ song_id: 'folder/1', title: 'เพลง MIDI', artist: 'ศิลปิน' }],
    })
    vi.stubGlobal('fetch', fn)

    // deterministic key
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i += 1) arr[i] = i + 1
          return arr
        },
      },
      configurable: true,
    })

    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), {
      target: { value: 'เพลง' },
    })

    const result = await screen.findByRole('button', { name: /เพลง MIDI/ })
    fireEvent.click(result)

    const plus = screen.getByRole('button', { name: 'เพิ่มคีย์' })
    fireEvent.click(plus)
    fireEvent.click(plus)
    expect(screen.getByText('+2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('/requests') && c.init?.method === 'POST')).toBe(true)
    })

    const post = calls.find((c) => c.url.includes('/requests') && c.init?.method === 'POST')
    const body = JSON.parse(String(post?.init?.body)) as Record<string, unknown>
    expect(body.media_source).toBe('midi')
    expect(body.pitch_adj).toBe(2)
    expect(body.singer_name).toBe('โบว์')
    expect(typeof body.idempotency_key).toBe('string')
    expect(String(body.idempotency_key)).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.song_id).toBe('folder/1')
  })

  it('sends the chosen key with a YouTube clip too', async () => {
    const { fn, calls } = makeFetchMock()
    vi.stubGlobal('fetch', fn)
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i += 1) arr[i] = 7
          return arr
        },
      },
      configurable: true,
    })

    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), {
      target: { value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    })

    const useLink = await screen.findByRole('button', { name: 'ใช้ลิงก์นี้' })
    fireEvent.click(useLink)

    fireEvent.click(screen.getByRole('button', { name: 'ลดคีย์' }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('/requests') && c.init?.method === 'POST')).toBe(true)
    })
    const post = calls.find((c) => c.url.includes('/requests') && c.init?.method === 'POST')
    const body = JSON.parse(String(post?.init?.body)) as Record<string, unknown>
    expect(body.media_source).toBe('youtube')
    expect(body.pitch_adj).toBe(-1)
    expect(body.video_id).toBe('dQw4w9WgXcQ')
    expect(body.song_id).toBe('dQw4w9WgXcQ')
  })

  it('reuses same idempotency key when retrying same failed attempt', async () => {
    let postCount = 0
    const keys: string[] = []
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/snapshot')) {
        return jsonResponse({ queue_version: 1, now_playing: null, queue: [] })
      }
      if (url.includes('/youtube-search')) {
      return jsonResponse({
        items: [{ video_id: 'abcdefghijk', title: 'Tom &amp; Jerry&#39;s song', channel_title: 'ช่อง', thumbnail_url: null }],
      })
    }
    if (url.includes('/library')) {
        return jsonResponse([{ song_id: 's1', title: 'Song A' }])
      }
      if (url.includes('/requests') && init?.method === 'POST') {
        postCount += 1
        const body = JSON.parse(String(init.body)) as { idempotency_key: string }
        keys.push(body.idempotency_key)
        if (postCount === 1) return jsonResponse({}, 500)
        return jsonResponse({}, 201)
      }
      if (url.includes('/requests')) return jsonResponse([])
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fn)
    Object.defineProperty(globalThis, 'crypto', {
      value: { getRandomValues: (arr: Uint8Array) => { arr.fill(9); return arr } },
      configurable: true,
    })

    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), {
      target: { value: 'Song' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /Song A/ }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    expect(await screen.findByText('ส่งไม่สำเร็จ กดลองใหม่ได้ (จะไม่ส่งซ้ำ)')).toBeInTheDocument()
    const retry = screen.getByRole('button', { name: 'ลองส่งอีกครั้ง' })
    fireEvent.click(retry)

    await waitFor(() => expect(postCount).toBe(2))
    expect(keys[0]).toBeTruthy()
    expect(keys[0]).toBe(keys[1])
  })

  it('sends this phone\'s guest id and normal speed with each request', async () => {
    const { fn, calls } = makeFetchMock({ library: [{ song_id: 'folder/1', title: 'Song A' }] })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), { target: { value: 'Song' } })
    fireEvent.click(await screen.findByRole('button', { name: /Song A/ }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    await waitFor(() => expect(calls.some((c) => c.init?.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')
    const body = JSON.parse(String(post?.init?.body)) as Record<string, unknown>
    expect(body.guest_id).toBe(localStorage.getItem('kuma.guestId'))
    expect(String(body.guest_id)).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.tempo_adj).toBe(1)
    expect(body.extra).toEqual({ title: 'Song A', avatar: { kind: 'preset', id: 'bear' } })
    // The same id is used to list this phone's songs.
    expect(calls.some((c) => c.url.includes(`/guests/${String(body.guest_id)}/requests`))).toBe(true)
  })

  it('shows the server\'s message when the guest is at the limit', async () => {
    const { fn } = makeFetchMock({
      library: [{ song_id: 'folder/1', title: 'Song A' }],
      postStatus: 429,
      postBody: { error: 'guest_limit', message: 'คุณขอเพลงค้างไว้ครบ 3 เพลงแล้ว รอให้เพลงของคุณได้ร้องก่อนนะ', limit: 3 },
    })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), { target: { value: 'Song' } })
    fireEvent.click(await screen.findByRole('button', { name: /Song A/ }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    expect(await screen.findByText('คุณขอเพลงค้างไว้ครบ 3 เพลงแล้ว รอให้เพลงของคุณได้ร้องก่อนนะ')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ลองส่งอีกครั้ง' })).not.toBeInTheDocument()
  })

  it('lists my songs, cancels a waiting one and controls the one playing', async () => {
    const { fn, calls } = makeFetchMock({
      mine: {
        limit: 3,
        waiting: 1,
        now_playing_request_id: 'r-play',
        requests: [
          { id: 'r-wait', status: 'Queued', song_id: 'A/1', media_source: 'midi', extra: { title: 'เพลงรอ' } },
          { id: 'r-play', status: 'Playing', song_id: 'A/2', media_source: 'midi', extra: { title: 'เพลงเล่นอยู่' } },
        ],
      },
    })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    expect(await screen.findByText('ขอได้อีก 2 เพลง')).toBeInTheDocument()
    expect(screen.getByText('เพลงรอ')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /เพลงของฉัน/ }))

    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/requests/r-wait/cancel'))).toBe(true))
    const cancel = calls.find((c) => c.url.endsWith('/requests/r-wait/cancel'))
    expect(JSON.parse(String(cancel?.init?.body)).guest_id).toBe(localStorage.getItem('kuma.guestId'))

    fireEvent.click(await screen.findByRole('button', { name: 'ปิดทำนองนำ' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/requests/r-play/control'))).toBe(true))
    const control = calls.find((c) => c.url.endsWith('/requests/r-play/control'))
    expect(JSON.parse(String(control?.init?.body)).action).toBe('guide_off')
    expect(await screen.findByRole('button', { name: 'เปิดทำนองนำ' })).toBeInTheDocument()
  })

  it('answers a key tap at once and sends only the last value', async () => {
    const { fn, calls } = makeFetchMock({
      mine: {
        limit: 3,
        waiting: 1,
        now_playing_request_id: null,
        requests: [{ id: 'r-wait', status: 'Queued', song_id: 'A/1', media_source: 'midi', pitch_adj: 0, extra: { title: 'เพลงรอ' } }],
      },
    })
    vi.stubGlobal('fetch', fn)
    render(<App />)
    await screen.findByText('เพลงรอ')
    fireEvent.click(screen.getByRole('tab', { name: /เพลงของฉัน/ }))
    const plus = screen.getByRole('button', { name: 'เพิ่มคีย์' })
    fireEvent.click(plus)
    fireEvent.click(plus)
    fireEvent.click(plus)
    expect(screen.getByText('+3')).toBeInTheDocument()
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/requests/r-wait/control'))).toBe(true))
    const sent = calls.filter((c) => c.url.endsWith('/requests/r-wait/control'))
    expect(sent).toHaveLength(1)
    expect(JSON.parse(String(sent[0].init?.body))).toMatchObject({ action: 'key', value: 3 })
  })

  it('searches YouTube on request and submits the picked clip with its title', async () => {
    const { fn, calls } = makeFetchMock()
    vi.stubGlobal('fetch', fn)
    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), { target: { value: 'ทอม' } })
    fireEvent.click(await screen.findByRole('button', { name: 'ค้น "ทอม" ทั่ว YouTube' }))
    fireEvent.click(await screen.findByText("Tom & Jerry's song"))
    // The list closes and the pick sits in the search box until cleared.
    expect(screen.queryByRole('button', { name: /Tom & Jerry's song/ })).not.toBeInTheDocument()
    expect(screen.getByDisplayValue("Tom & Jerry's song")).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')
    const body = JSON.parse(String(post?.init?.body))
    expect(body.media_source).toBe('youtube')
    expect(JSON.stringify(body)).toContain("Tom & Jerry's song")
    // The old clip list is gone once the request is sent.
    await waitFor(() => expect(screen.queryByText('คลิป YouTube')).not.toBeInTheDocument())
  })

  it('tells the guest where their song is in the queue', async () => {
    const { fn } = makeFetchMock({
      mine: {
        limit: 3,
        waiting: 1,
        now_playing_request_id: null,
        requests: [{ id: 'q1', status: 'Queued', song_id: 'v', media_source: 'youtube', extra: { title: 'เพลงของฉัน' } }],
      },
    })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    expect(await screen.findByText('เพลงถัดไปเป็นของคุณ เตรียมตัวได้เลย')).toBeInTheDocument()
  })

  it('asks a first-time guest for a name and avatar once, then shows the form', async () => {
    localStorage.clear()
    const { fn } = makeFetchMock()
    vi.stubGlobal('fetch', fn)
    render(<App />)

    expect(await screen.findByText('ยินดีต้อนรับ! ก่อนร้อง บอกชื่อหน่อย')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ขอเพลงนี้' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'เข้าห้องเลย' }))
    expect(await screen.findByText('ใส่ชื่อก่อนนะ')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('เช่น โบว์'), { target: { value: ' นัท ' } })
    const picker = screen.getByRole('radiogroup', { name: 'เลือกหน้าตา' })
    fireEvent.click(within(picker).getByRole('radio', { name: 'จิ้งจอก' }))
    expect(within(picker).getByRole('radio', { name: 'จิ้งจอก' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'เข้าห้องเลย' }))

    expect(await screen.findByRole('searchbox')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('kuma.profile')!)).toEqual({ name: 'นัท', avatar: { kind: 'preset', id: 'fox' } })
    // The header chip opens the same form to edit it.
    fireEvent.click(screen.getByRole('button', { name: 'แก้โปรไฟล์ นัท' }))
    expect(await screen.findByText('แก้โปรไฟล์')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }))
    expect(await screen.findByRole('searchbox')).toBeInTheDocument()
  })

  it('hands the mic to nobody in particular: "????" with the mystery avatar', async () => {
    const { fn, calls } = makeFetchMock({ library: [{ song_id: 'folder/1', title: 'Song A' }] })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), { target: { value: 'Song' } })
    fireEvent.click(await screen.findByRole('button', { name: /Song A/ }))
    const chooser = screen.getByRole('radiogroup', { name: 'ส่งไมค์ให้' })
    expect(within(chooser).getByRole('radio', { name: 'ฉันเอง' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(chooser).getByRole('radio', { name: 'ไม่ระบุ' }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')
    const body = JSON.parse(String(post?.init?.body))
    expect(body.singer_name).toBe('????')
    expect(body.extra).toEqual({ title: 'Song A', avatar: { kind: 'mystery' } })
  })

  it('hands the mic to someone else and remembers them for next time', async () => {
    const { fn, calls } = makeFetchMock({ library: [{ song_id: 'folder/1', title: 'Song A' }] })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    fireEvent.change(await screen.findByPlaceholderText('พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…'), { target: { value: 'Song' } })
    fireEvent.click(await screen.findByRole('button', { name: /Song A/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'คนอื่น' }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))
    expect(await screen.findByText('ใส่ชื่อคนร้องก่อนนะ')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('เช่น พี่หมี'), { target: { value: 'พี่หมี' } })
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'หน้าตาคนร้อง' })).getByRole('radio', { name: 'กบ' }))
    fireEvent.click(screen.getByRole('button', { name: 'ขอเพลงนี้' }))

    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.url.endsWith('/requests') && c.init?.method === 'POST')
    const body = JSON.parse(String(post?.init?.body))
    expect(body.singer_name).toBe('พี่หมี')
    expect(body.extra.avatar).toEqual({ kind: 'preset', id: 'frog' })
    expect(JSON.parse(localStorage.getItem('kuma.otherSinger')!)).toEqual({ name: 'พี่หมี', avatar: { kind: 'preset', id: 'frog' } })
  })

  it('shows singer avatars in the queue', async () => {
    const { fn } = makeFetchMock()
    vi.stubGlobal('fetch', fn)
    const { container } = render(<App />)
    expect(await screen.findByText('ร้องโดย นัท')).toBeInTheDocument()
    expect(container.querySelector('.queue-list .avatar-mystery')).not.toBeNull()
    // No avatar sent: the first letter on a plain circle.
    expect(container.querySelector('.now-playing .avatar-plain')?.textContent).toBe('โ')
  })

  it('asks for the admin PIN when the admin link has no token', async () => {
    window.location.hash = '#/admin/ROOM1'
    sessionStorage.clear()
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.includes('/snapshot')) return jsonResponse({ queue_version: 1, now_playing: null, queue: [] })
      if (url.endsWith('/admin-login')) {
        const pin = (JSON.parse(String(init?.body)) as { pin: string }).pin
        return pin === '1234'
          ? jsonResponse({ token: 'admin-token', expires_at: '2026-12-26T00:00:00Z' })
          : jsonResponse({ error: 'wrong_pin', message: 'PIN ไม่ถูกต้อง', attempts_left: 4 }, 401)
      }
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fn)
    render(<App />)

    const field = await screen.findByLabelText('PIN ผู้ดูแล (ตัวเลข 4-8 หลัก)')
    fireEvent.change(field, { target: { value: '9999' } })
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }))
    expect(await screen.findByText('PIN ไม่ถูกต้อง')).toBeInTheDocument()

    fireEvent.change(field, { target: { value: '12a34' } })
    expect((field as HTMLInputElement).value).toBe('1234')
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }))
    expect(await screen.findByText('ยังไม่มีเพลงในคิว')).toBeInTheDocument()
    expect(sessionStorage.getItem('kuma.adminToken.ROOM1')).toBe('admin-token')
    // The PIN never goes into the URL.
    expect(window.location.hash).toBe('#/admin/ROOM1')
  })
})
