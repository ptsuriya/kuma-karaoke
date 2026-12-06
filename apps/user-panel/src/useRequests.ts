import { useCallback, useEffect, useState } from 'react'
import { fetchRequests } from './api'
import { loadSubmittedKeys } from './requestStore'
import type { SessionRequest } from './types'

const POLL_MS = 5000

export function useMyRequests(code: string | null): {
  mine: SessionRequest[]
  refresh: () => Promise<void>
} {
  const [mine, setMine] = useState<SessionRequest[]>([])

  const refresh = useCallback(async () => {
    if (!code) {
      setMine([])
      return
    }
    const keys = new Set(loadSubmittedKeys())
    if (keys.size === 0) {
      setMine([])
      return
    }
    try {
      const all = await fetchRequests(code)
      setMine(all.filter((r) => keys.has(r.idempotency_key)))
    } catch {
      // keep previous list on transient error
    }
  }, [code])

  useEffect(() => {
    void refresh()
    if (!code) return
    const timer = window.setInterval(() => {
      void refresh()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [code, refresh])

  return { mine, refresh }
}
