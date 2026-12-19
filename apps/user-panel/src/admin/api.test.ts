import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandBody, sendHostCommand } from './api'

describe('commandBody', () => {
  it('puts a tablet setting in payload', () => {
    expect(commandBody({ type: 'setting', key: 'volume', value: 60, expectedQueueVersion: 2 })).toEqual({
      type: 'setting',
      request_id: null,
      to_index: null,
      expected_queue_version: 2,
      payload: { key: 'volume', value: 60 },
    })
  })

  it('builds a skip body with null request_id and to_index', () => {
    expect(commandBody({ type: 'skip', expectedQueueVersion: 4 })).toEqual({
      type: 'skip',
      request_id: null,
      to_index: null,
      expected_queue_version: 4,
    })
  })

  it('builds a remove body with the request id', () => {
    expect(commandBody({ type: 'remove', requestId: 'req-1', expectedQueueVersion: 4 })).toEqual({
      type: 'remove',
      request_id: 'req-1',
      to_index: null,
      expected_queue_version: 4,
    })
  })

  it('builds a move body with request id and target index', () => {
    expect(
      commandBody({ type: 'move', requestId: 'req-1', toIndex: 2, expectedQueueVersion: 4 }),
    ).toEqual({
      type: 'move',
      request_id: 'req-1',
      to_index: 2,
      expected_queue_version: 4,
    })
  })
})

describe('sendHostCommand', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function captureFetch(status = 201) {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return { ok: status >= 200 && status < 300, status } as Response
    })
    vi.stubGlobal('fetch', fn)
    return calls
  }

  it('posts the expected body shape and keeps the token in the Authorization header', async () => {
    const calls = captureFetch()

    await sendHostCommand({
      code: 'ROOM1',
      token: 'secret-token',
      command: { type: 'skip', expectedQueueVersion: 7 },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('/api/sessions/ROOM1/commands')
    expect(calls[0].init?.method).toBe('POST')

    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer secret-token')

    const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>
    expect(body).toEqual({
      type: 'skip',
      request_id: null,
      to_index: null,
      expected_queue_version: 7,
    })
    expect(JSON.stringify(body)).not.toContain('secret-token')
  })

  it('posts remove and move bodies', async () => {
    const calls = captureFetch()

    await sendHostCommand({
      code: 'ROOM1',
      token: 'secret-token',
      command: { type: 'remove', requestId: 'req-1', expectedQueueVersion: 2 },
    })
    await sendHostCommand({
      code: 'ROOM1',
      token: 'secret-token',
      command: { type: 'move', requestId: 'req-1', toIndex: 0, expectedQueueVersion: 2 },
    })

    const removeBody = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>
    expect(removeBody).toEqual({
      type: 'remove',
      request_id: 'req-1',
      to_index: null,
      expected_queue_version: 2,
    })

    const moveBody = JSON.parse(String(calls[1].init?.body)) as Record<string, unknown>
    expect(moveBody).toEqual({
      type: 'move',
      request_id: 'req-1',
      to_index: 0,
      expected_queue_version: 2,
    })
  })

  it('throws on a rejected command', async () => {
    captureFetch(401)
    await expect(
      sendHostCommand({
        code: 'ROOM1',
        token: 'bad',
        command: { type: 'skip', expectedQueueVersion: 0 },
      }),
    ).rejects.toMatchObject({ status: 401 })
  })
})
