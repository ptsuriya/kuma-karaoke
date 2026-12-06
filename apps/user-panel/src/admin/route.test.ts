import { describe, expect, it } from 'vitest'
import { parseAdminHash } from './route'

describe('parseAdminHash', () => {
  it('parses code and token from the second #', () => {
    expect(parseAdminHash('#/admin/ABCD#secret-token')).toEqual({
      code: 'ABCD',
      token: 'secret-token',
    })
  })

  it('treats a hash with no second # as an admin route with no token', () => {
    expect(parseAdminHash('#/admin/ABCD')).toEqual({ code: 'ABCD', token: null })
  })

  it('treats an empty token after the second # as no token', () => {
    expect(parseAdminHash('#/admin/ABCD#')).toEqual({ code: 'ABCD', token: null })
  })

  it('decodes an encoded code', () => {
    expect(parseAdminHash('#/admin/A%20B#tok')).toEqual({ code: 'A B', token: 'tok' })
  })

  it('ignores non-admin routes', () => {
    expect(parseAdminHash('')).toBeNull()
    expect(parseAdminHash('#/j/ROOM1')).toBeNull()
    expect(parseAdminHash('#/admin/')).toBeNull()
  })
})
