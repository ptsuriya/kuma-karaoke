/** Returns the video id of a YouTube link, or null for anything else. */
export function youtubeId(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '')
  const parts = url.pathname.split('/').filter(Boolean)
  let id: string | null | undefined
  if (host === 'youtu.be') id = parts[0]
  else if (host === 'youtube.com') {
    id = ['shorts', 'embed', 'live'].includes(parts[0])
      ? parts[1]
      : url.searchParams.get('v')
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null
}
