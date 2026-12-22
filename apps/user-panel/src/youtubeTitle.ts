import { useEffect, useState } from 'react'

const titles = new Map<string, Promise<string | null>>()

/**
 * A clip's own title, from YouTube's public oEmbed address: no key and no
 * search quota. Null when YouTube does not say (private or deleted clip, no
 * internet, or slower than 4 s). Same file in both apps.
 */
export function youtubeTitle(videoId: string): Promise<string | null> {
  const known = titles.get(videoId)
  if (known) return known
  const page = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)
  const asked = fetch(`https://www.youtube.com/oembed?format=json&url=${page}`, { signal: AbortSignal.timeout(4000) })
    .then(async (response) => {
      if (!response.ok) return null
      const { title } = (await response.json()) as { title?: unknown }
      return typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : null
    })
    .catch(() => null)
  titles.set(videoId, asked)
  // A miss may be a lost connection: ask again next time.
  void asked.then((title) => {
    if (title === null) titles.delete(videoId)
  })
  return asked
}

/** The title of a pasted link's clip: undefined while asking, null when there is none to be had. */
export function useYouTubeTitle(videoId: string | null): string | null | undefined {
  const [found, setFound] = useState<{ videoId: string; title: string | null } | null>(null)
  useEffect(() => {
    if (!videoId) return
    let gone = false
    void youtubeTitle(videoId).then((title) => {
      if (!gone) setFound({ videoId, title })
    })
    return () => {
      gone = true
    }
  }, [videoId])
  return found && found.videoId === videoId ? found.title : undefined
}
