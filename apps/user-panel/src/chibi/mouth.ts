// Mouths, noses and facial hair (docs/CHIBI-SPEC.md, layer 7).
import type { Part } from './core'

export const MOUTHS: Part[] = [
  { id: 'smile', label: 'ยิ้ม', draw: () => `<path d="M92 129 Q100 135 108 129" fill="none" stroke="#b13a4a" stroke-width="2.6" stroke-linecap="round"/>` },
]

export const NOSES: Part[] = [
  { id: 'dot', label: 'จุด', draw: (c) => `<path d="M97 117 Q100 120 103 117" fill="none" stroke="${c.shade(c.skin, 0.35)}" stroke-width="2" stroke-linecap="round"/>` },
]

export const FACIAL_HAIR: Part[] = [{ id: 'none', label: 'ไม่มี', draw: () => '' }]
