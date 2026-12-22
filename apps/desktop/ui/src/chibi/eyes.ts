// Eyes and brows (docs/CHIBI-SPEC.md, layer 7). A short list on purpose:
// a few that look clearly different beat many that look alike.
import type { DrawCtx, Part } from './core'

const INK = '#2c1d2a'
/** Draws one eye at the left, then its mirror image at the right. */
const both = (left: string) => `${left}<g transform="translate(200 0) scale(-1 1)">${left}</g>`

const big = (c: DrawCtx) =>
  [78, 122]
    .map(
      (x) =>
        `<ellipse cx="${x}" cy="101" rx="10.5" ry="13.5" fill="${INK}"/><ellipse cx="${x}" cy="104" rx="8.6" ry="10" fill="${c.eye}"/><ellipse cx="${x}" cy="101" rx="4.6" ry="6" fill="${c.shade(c.eye, 0.6)}"/><path d="M${x - 6} 108 Q${x} 115 ${x + 6} 108 Q${x} 111 ${x - 6} 108 Z" fill="#fff" opacity=".45"/><circle cx="${x + 3.6}" cy="95.5" r="4" fill="#fff"/><circle cx="${x - 4}" cy="106" r="1.9" fill="#fff"/>`,
    )
    .join('') + both(`<path d="M67 95 Q70 88 78 87.4 M68 94 L63 91" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`)

export const EYES: Part[] = [
  { id: 'big', label: 'ตาโต', draw: big },
  {
    id: 'small',
    label: 'ตาเล็ก',
    draw: () => [78, 122].map((x) => `<ellipse cx="${x}" cy="101" rx="5.2" ry="7" fill="${INK}"/><circle cx="${x + 1.8}" cy="98" r="2" fill="#fff"/>`).join(''),
  },
  {
    id: 'narrow',
    label: 'ตาตี่',
    draw: (c) =>
      both(
        `<path d="M71 99 Q78 111 86 99 Z" fill="${c.shade(c.eye, 0.35)}"/><path d="M66 102 Q74 95 90 99" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/><path d="M73 108 Q79 110 84 107" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>`,
      ),
  },
  { id: 'happy', label: 'ตายิ้ม', draw: () => both(`<path d="M68 104 Q78 91 88 104" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round"/>`) },
]

export const BROWS: Part[] = [
  { id: 'soft', label: 'โค้งนุ่ม', draw: (c) => both(`<path d="M67 84 Q77 77.5 88 82" fill="none" stroke="${c.shade(c.hair, 0.3)}" stroke-width="2.6" stroke-linecap="round"/>`) },
  { id: 'thick', label: 'หนา', draw: (c) => both(`<path d="M66 83 Q77 77 89 81" fill="none" stroke="${c.shade(c.hair, 0.3)}" stroke-width="5" stroke-linecap="round"/>`) },
  { id: 'sharp', label: 'เฉียงมั่นใจ', draw: (c) => both(`<path d="M66 79 L88 85" fill="none" stroke="${c.shade(c.hair, 0.3)}" stroke-width="3.6" stroke-linecap="round"/>`) },
]
