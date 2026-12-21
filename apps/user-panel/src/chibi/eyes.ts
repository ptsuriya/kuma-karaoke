// Eyes and brows (docs/CHIBI-SPEC.md, layer 7). Eyes are drawn inside the
// .ch-blink group, so they should be centred on y = 100.
import type { Part } from './core'

export const EYES: Part[] = [
  {
    id: 'sparkle',
    label: 'ตาวิ้ง',
    draw: (c) =>
      [78, 122]
        .map(
          (x) =>
            `<ellipse cx="${x}" cy="100" rx="10" ry="13" fill="#2c1d2a"/><ellipse cx="${x}" cy="102" rx="8" ry="10" fill="${c.eye}"/><ellipse cx="${x}" cy="105" rx="5" ry="6" fill="${c.shade(c.eye, 0.5)}"/><circle cx="${x + 3}" cy="95" r="3.6" fill="#fff"/><circle cx="${x - 3}" cy="108" r="1.8" fill="#fff"/>`,
        )
        .join(''),
  },
]

export const BROWS: Part[] = [
  { id: 'soft', label: 'ปกติ', draw: (c) => `<path d="M68 84 Q78 79 88 83 M112 83 Q122 79 132 84" fill="none" stroke="${c.hairShade}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'none', label: 'ไม่มี', draw: () => '' },
]
