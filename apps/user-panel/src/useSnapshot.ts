import { applyHostColors } from './Ambient'
import { useEffect, useState } from 'react'
import { fetchSnapshot } from './api'
import type { Snapshot } from './types'

const POLL_MS = 3000
const OFFLINE_AFTER_FAILURES = 3

interface SnapshotState {
  snapshot: Snapshot | null
  offline: boolean
  loading: boolean
  error: string | null
}

export function useSnapshot(code: string | null): SnapshotState {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [failures, setFailures] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!code) {
      setSnapshot(null)
      setFailures(0)
      setLoading(false)
      setError('missing-code')
      return
    }

    let disposed = false
    let inFlight: AbortController | null = null
    let timer: number | null = null

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }

    const schedule = () => {
      clearTimer()
      if (disposed) return
      timer = window.setTimeout(() => {
        void tick()
      }, POLL_MS)
    }

    const tick = async () => {
      if (disposed) return
      if (document.hidden) {
        schedule()
        return
      }
      inFlight?.abort()
      const controller = new AbortController()
      inFlight = controller
      try {
        const next = await fetchSnapshot(code, controller.signal)
        if (disposed) return
        setSnapshot(next)
        applyHostColors(next.settings?.theme_colors)
        setFailures(0)
        setError(null)
        setLoading(false)
      } catch (err) {
        if (disposed || controller.signal.aborted) return
        setFailures((prev) => prev + 1)
        setError(err instanceof Error ? err.message : 'unknown')
        setLoading(false)
      } finally {
        if (inFlight === controller) inFlight = null
        schedule()
      }
    }

    const onVisibility = () => {
      if (!document.hidden) {
        void tick()
      }
    }

    document.addEventListener('visibilitychange', onVisibility)
    void tick()

    return () => {
      disposed = true
      clearTimer()
      inFlight?.abort()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [code])

  return {
    snapshot,
    offline: failures >= OFFLINE_AFTER_FAILURES,
    loading,
    error,
  }
}
