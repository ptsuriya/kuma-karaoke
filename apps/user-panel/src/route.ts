export function parseJoinCode(hash: string): string | null {
  const match = hash.match(/^#\/j\/([^/?#]+)/)
  if (!match) return null
  try {
    const decoded = decodeURIComponent(match[1]).trim()
    return decoded.length > 0 ? decoded : null
  } catch {
    return null
  }
}

export function currentJoinCode(): string | null {
  return parseJoinCode(window.location.hash)
}
