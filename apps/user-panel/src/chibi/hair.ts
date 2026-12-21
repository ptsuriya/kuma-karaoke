// Hair styles (docs/CHIBI-SPEC.md, layers 2 and 8). Each style has a back
// layer (behind the body) and a front layer (over the face).
import type { DrawCtx } from './core'

export type HairStyle = { id: string; label: string; back: (c: DrawCtx) => string; front: (c: DrawCtx) => string }

export const HAIR: HairStyle[] = [
  {
    id: 'short',
    label: 'สั้น',
    back: () => '',
    front: (c) =>
      `<path d="M42 96 Q36 30 100 28 Q164 30 158 96 L148 74 L136 86 L128 64 L112 80 L100 58 L88 80 L72 64 L64 86 L52 74 Z" fill="${c.hair}" ${c.line(c.hair)}/>`,
  },
]
