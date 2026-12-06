export interface AdminRoute {
  code: string
  token: string | null
}

/**
 * Parse an admin hash shaped `#/admin/<code>#<token>`.
 *
 * The token lives after a *second* `#` so it never becomes part of a normal
 * URL bar history entry or leaks through a Referer header. A hash with no
 * second `#` is a valid admin route with no token.
 */
export function parseAdminHash(hash: string): AdminRoute | null {
  const match = hash.match(/^#\/admin\/([^/?#]+)(?:#(.*))?$/s)
  if (!match) return null
  let code: string
  try {
    code = decodeURIComponent(match[1]).trim()
  } catch {
    return null
  }
  if (!code) return null
  const rawToken = match[2]
  const token = rawToken && rawToken.trim().length > 0 ? rawToken.trim() : null
  return { code, token }
}

export function currentAdminRoute(): AdminRoute | null {
  return parseAdminHash(window.location.hash)
}
