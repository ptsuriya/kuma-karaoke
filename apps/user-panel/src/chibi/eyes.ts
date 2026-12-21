// Eyes and brows (docs/CHIBI-SPEC.md, layer 7). Eyes are drawn inside the
// .ch-blink group, so they are centred around y = 100.
import type { DrawCtx, Part } from './core'

const INK = '#2c1d2a'
const pair = (draw: (x: number, side: 'l' | 'r') => string) => draw(78, 'l') + draw(122, 'r')
const iris = (c: DrawCtx, x: number, cy = 101, rx = 7, ry = 10) =>
  `<ellipse cx="${x}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c.eye}"/><ellipse cx="${x}" cy="${cy + 3}" rx="${Math.max(2, rx - 2)}" ry="${Math.max(3, ry - 4)}" fill="${c.shade(c.eye, 0.42)}"/>`
const shine = (x: number, y = 95) =>
  `<circle cx="${x + 3}" cy="${y}" r="2.8" fill="#fff"/><circle cx="${x - 2.5}" cy="${y + 9}" r="1.35" fill="#fff"/>`

export const EYES: Part[] = [
  {
    id: 'sparkle',
    label: 'ตาวิ้ง',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="100" rx="10" ry="13" fill="${INK}"/>${iris(c, x, 102, 8, 10)}${shine(x, 94)}`),
  },
  {
    id: 'round',
    label: 'กลม',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="100" rx="10" ry="12" fill="#fff" stroke="${INK}" stroke-width="2"/>${iris(c, x)}${shine(x)}`),
  },
  {
    id: 'happy',
    label: 'ยิ้ม',
    draw: () => pair((x) => `<path d="M${x - 9} 104 Q${x} 92 ${x + 9} 104" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`),
  },
  {
    id: 'wink',
    label: 'ขยิบ',
    draw: (c) =>
      `<ellipse cx="78" cy="100" rx="10" ry="12" fill="#fff" stroke="${INK}" stroke-width="2"/>${iris(c, 78)}${shine(78)}<path d="M113 101 Q122 108 131 101 M115 103 L112 106 M129 103 L132 106" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  {
    id: 'sleepy',
    label: 'ง่วง',
    draw: (c) => pair((x) => `<path d="M${x - 10} 98 Q${x} 91 ${x + 10} 98 L${x + 9} 105 Q${x} 111 ${x - 9} 105 Z" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>${iris(c, x, 104, 6.5, 7)}<path d="M${x - 10} 98 Q${x} 91 ${x + 10} 98 L${x + 9} 101 Q${x} 96 ${x - 9} 101 Z" fill="${c.shade(c.skin, 0.08)}"/>`),
  },
  {
    id: 'star',
    label: 'ดาว',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="100" rx="10" ry="12" fill="#fff" stroke="${INK}" stroke-width="2"/>${iris(c, x)}<path d="M${x + 2} 91 l1.6 4 4.1 .2 -3.2 2.5 1.1 4 -3.6 -2.2 -3.5 2.2 1.1 -4 -3.2 -2.5 4.1 -.2 Z" fill="#fff"/>`),
  },
  {
    id: 'heart',
    label: 'หัวใจ',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="100" rx="10" ry="12" fill="#fff" stroke="${INK}" stroke-width="2"/><path d="M${x} 109 Q${x - 7} 104 ${x - 5} 98 Q${x - 3} 94 ${x} 98 Q${x + 3} 94 ${x + 5} 98 Q${x + 7} 104 ${x} 109 Z" fill="${c.eye}"/><path d="M${x} 107 Q${x - 4} 103 ${x - 3} 100 Q${x - 2} 98 ${x} 100 Q${x + 2} 98 ${x + 3} 100 Q${x + 4} 103 ${x} 107 Z" fill="${c.shade(c.eye, 0.42)}"/><circle cx="${x - 2.5}" cy="98" r="1.15" fill="#fff"/>`),
  },
  {
    id: 'cat',
    label: 'แมว',
    draw: (c) => pair((x) => `<path d="M${x - 11} 100 Q${x - 5} 91 ${x} 92 Q${x + 7} 92 ${x + 11} 100 Q${x + 5} 109 ${x} 108 Q${x - 6} 108 ${x - 11} 100 Z" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M${x} 94 Q${x + 5} 100 ${x} 106 Q${x - 5} 100 ${x} 94 Z" fill="${c.eye}"/><path d="M${x - 1} 95 L${x + 1} 105" stroke="${c.shade(c.eye, 0.42)}" stroke-width="2" stroke-linecap="round"/><circle cx="${x + 3}" cy="96" r="1.4" fill="#fff"/>`),
  },
  {
    id: 'sharp',
    label: 'มุ่งมั่น',
    draw: (c) => pair((x, side) => { const tilt = side === 'l' ? 3 : -3; return `<path d="M${x - 11} ${101 + tilt} L${x + 10} ${97 - tilt} L${x + 8} 106 Q${x} 112 ${x - 9} 105 Z" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>${iris(c, x, 103, 5.5, 7)}<path d="M${x - 11} ${98 + tilt} L${x + 10} ${94 - tilt}" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>${shine(x, 98)}` }),
  },
  {
    id: 'shoujo',
    label: 'หวาน',
    draw: (c) => pair((x, side) => { const lash = side === 'l' ? -1 : 1; return `<ellipse cx="${x}" cy="100" rx="11" ry="14" fill="#fff" stroke="${INK}" stroke-width="2.2"/>${iris(c, x, 102, 8.5, 11)}<ellipse cx="${x}" cy="106" rx="5.5" ry="5" fill="${c.shade(c.eye, 0.42)}"/>${shine(x, 93)}<path d="M${x + lash * 9} 90 L${x + lash * 12} 87 M${x + lash * 10} 94 L${x + lash * 13} 93" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>` }),
  },
  {
    id: 'dot',
    label: 'จุด',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="100" rx="7" ry="8" fill="#fff" stroke="${INK}" stroke-width="1.8"/><circle cx="${x}" cy="101" r="3.5" fill="${c.eye}"/><circle cx="${x}" cy="102" r="1.7" fill="${c.shade(c.eye, 0.42)}"/><circle cx="${x + 1.2}" cy="99.5" r=".9" fill="#fff"/>`),
  },
  {
    id: 'teary',
    label: 'น้ำตา',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="99" rx="10" ry="12" fill="#fff" stroke="${INK}" stroke-width="2"/>${iris(c, x, 101, 7.5, 9.5)}${shine(x, 93)}<path d="M${x + 8} 107 Q${x + 12} 111 ${x + 8} 114 Q${x + 4} 111 ${x + 8} 107 Z" fill="#fff" opacity=".88"/><path d="M${x + 8} 108 Q${x + 10} 111 ${x + 8} 112" fill="none" stroke="${c.eye}" stroke-width="1.5" stroke-linecap="round"/>`),
  },
  {
    id: 'closed',
    label: 'สงบ',
    draw: () => pair((x) => `<path d="M${x - 9} 100 Q${x} 106 ${x + 9} 100" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`),
  },
  {
    id: 'surprised',
    label: 'ตกใจ',
    draw: (c) => pair((x) => `<ellipse cx="${x}" cy="100" rx="10" ry="13" fill="#fff" stroke="${INK}" stroke-width="2"/><circle cx="${x}" cy="102" r="4" fill="${c.eye}"/><circle cx="${x}" cy="103" r="2" fill="${c.shade(c.eye, 0.42)}"/><circle cx="${x + 1.5}" cy="100.5" r="1" fill="#fff"/>`),
  },
]

export const BROWS: Part[] = [
  { id: 'soft', label: 'นุ่ม', draw: (c) => `<path d="M68 85 Q78 80 88 84 M112 84 Q122 80 132 85" fill="none" stroke="${c.hairShade}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'thick', label: 'หนา', draw: (c) => `<path d="M67 85 Q78 79 89 83 L88 86 Q78 83 68 88 Z M111 83 Q122 79 133 85 L132 88 Q122 83 112 86 Z" fill="${c.hairShade}"/>` },
  { id: 'angry', label: 'โกรธ', draw: (c) => `<path d="M68 84 L88 88 M112 88 L132 84" fill="none" stroke="${c.hairShade}" stroke-width="3" stroke-linecap="round"/>` },
  { id: 'worried', label: 'กังวล', draw: (c) => `<path d="M68 87 Q78 79 88 83 M112 83 Q122 79 132 87" fill="none" stroke="${c.hairShade}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'raised', label: 'เลิก', draw: (c) => `<path d="M68 85 Q78 80 88 84 M112 80 Q122 77 132 81" fill="none" stroke="${c.hairShade}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'short', label: 'สั้น', draw: (c) => `<circle cx="77" cy="84" r="2" fill="${c.hairShade}"/><circle cx="123" cy="84" r="2" fill="${c.hairShade}"/>` },
  { id: 'arched', label: 'โค้ง', draw: (c) => `<path d="M68 86 Q78 77 88 86 M112 86 Q122 77 132 86" fill="none" stroke="${c.hairShade}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'none', label: 'ไม่มี', draw: () => '' },
]
