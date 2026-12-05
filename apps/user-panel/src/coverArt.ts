const MIDI_BADGE = 'MIDI'

export function firstGraphemeCluster(title: string): string {
  const trimmed = title.trim()
  if (!trimmed) return '?'
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('th', { granularity: 'grapheme' })
    const iterator = segmenter.segment(trimmed)[Symbol.iterator]()
    const next = iterator.next()
    if (!next.done && next.value.segment) {
      return next.value.segment
    }
  }
  return Array.from(trimmed)[0] ?? '?'
}

// FNV-1a 32-bit hash, deterministic for same input.
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function hueFromSongId(songId: string): number {
  return fnv1a(songId) % 360
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function coverArt(songId: string, title: string, key: string): string {
  const hue = hueFromSongId(songId)
  const hue2 = (hue + 38) % 360
  const letter = escapeXml(firstGraphemeCluster(title))
  const safeKey = escapeXml(key)
  const safeBadge = escapeXml(MIDI_BADGE)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180" role="img" aria-label="${escapeXml(title)}">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="hsl(${hue} 62% 42%)"/>
      <stop offset="100%" stop-color="hsl(${hue2} 58% 28%)"/>
    </linearGradient>
  </defs>
  <rect width="320" height="180" fill="url(#g)"/>
  <circle cx="250" cy="40" r="72" fill="rgba(255,255,255,0.08)"/>
  <circle cx="40" cy="160" r="56" fill="rgba(0,0,0,0.12)"/>
  <text x="160" y="98" text-anchor="middle" font-family="'Noto Sans Thai','Noto Sans',sans-serif" font-size="72" font-weight="700" fill="#fff">${letter}</text>
  <rect x="14" y="138" rx="6" ry="6" width="52" height="28" fill="rgba(0,0,0,0.35)"/>
  <text x="40" y="157" text-anchor="middle" font-family="'Noto Sans Thai','Noto Sans',sans-serif" font-size="14" font-weight="700" fill="#fff">${safeBadge}</text>
  <text x="306" y="157" text-anchor="end" font-family="'Noto Sans Thai','Noto Sans',sans-serif" font-size="16" font-weight="600" fill="rgba(255,255,255,0.92)">${safeKey}</text>
</svg>`
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`
}

export function youtubeThumbnail(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
}
