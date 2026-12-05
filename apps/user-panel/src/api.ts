import { parseSnapshot, type Snapshot } from './types'

export async function fetchSnapshot(code: string, signal?: AbortSignal): Promise<Snapshot> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(code)}/snapshot`, {
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new Error(`snapshot ${res.status}`)
  }
  const data: unknown = await res.json()
  const parsed = parseSnapshot(data)
  if (!parsed) {
    throw new Error('invalid snapshot')
  }
  return parsed
}
