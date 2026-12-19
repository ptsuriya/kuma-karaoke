import { useCallback, useEffect, useState } from 'react'
import { fetchMyRequests } from './api'
import { loadGuestId } from './requestStore'
import type { MyRequests } from './types'

const POLL_MS = 4000

/** Polls this phone's own requests (G5): limit, songs waiting, what is playing. */
export function useMyRequests(code: string | null): {
  mine: MyRequests | null
  guestId: string
  refresh: () => Promise<void>
} {
  const [guestId] = useState(loadGuestId)
  const [mine, setMine] = useState<MyRequests | null>(null)

  const refresh = useCallback(async () => {
    if (!code) {
      setMine(null)
      return
    }
    try {
      setMine(await fetchMyRequests(code, guestId))
    } catch {
      // keep previous list on transient error
    }
  }, [code, guestId])

  useEffect(() => {
    void refresh()
    if (!code) return
    const timer = window.setInterval(() => {
      void refresh()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [code, refresh])

  return { mine, guestId, refresh }
}
