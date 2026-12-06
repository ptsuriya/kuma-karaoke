import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIdempotencyKey } from './idempotency'

const originalCrypto = globalThis.crypto

afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(globalThis, 'crypto', { value: originalCrypto, configurable: true })
})

describe('createIdempotencyKey', () => {
  it('uses crypto.getRandomValues and works when randomUUID is unavailable', () => {
    const bytes = new Uint8Array(16)
    for (let i = 0; i < 16; i += 1) bytes[i] = i
    const getRandomValues = vi.fn((arr: Uint8Array) => {
      arr.set(bytes)
      return arr
    })

    Object.defineProperty(globalThis, 'crypto', {
      value: { getRandomValues }, // no randomUUID
      configurable: true,
    })

    const key = createIdempotencyKey()
    expect(getRandomValues).toHaveBeenCalledOnce()
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    // version/variant bits forced
    expect(key[14]).toBe('4')
    expect(['8', '9', 'a', 'b']).toContain(key[19])
  })

  it('produces different keys when random bytes differ', () => {
    let n = 0
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i += 1) arr[i] = (i + n) & 0xff
          n += 1
          return arr
        },
      },
      configurable: true,
    })
    const a = createIdempotencyKey()
    const b = createIdempotencyKey()
    expect(a).not.toBe(b)
  })
})
