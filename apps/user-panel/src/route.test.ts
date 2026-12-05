import { describe, expect, it } from 'vitest'
import { parseJoinCode } from './route'

describe('parseJoinCode', () => {
  it('extracts code from hash route', () => {
    expect(parseJoinCode('#/j/ABC123')).toBe('ABC123')
  })

  it('decodes encoded code', () => {
    expect(parseJoinCode('#/j/A%20B')).toBe('A B')
  })

  it('returns null for invalid routes', () => {
    expect(parseJoinCode('')).toBeNull()
    expect(parseJoinCode('#/other')).toBeNull()
    expect(parseJoinCode('#/j/')).toBeNull()
  })
})
