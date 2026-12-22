// Glasses and headwear (docs/CHIBI-SPEC.md, layers 9 and 10).
import type { Part } from './core'

const PLUM = '#5b3a52'

export const GLASSES: Part[] = [
  { id: 'none', label: 'ไม่ใส่', draw: () => '' },
  {
    id: 'round', label: 'กลม', draw: (c) =>
      `<g><circle cx="78" cy="101" r="15" fill="${c.accent}" opacity=".14" ${c.line(PLUM)}/><circle cx="122" cy="101" r="15" fill="${c.accent}" opacity=".14" ${c.line(PLUM)}/><path d="M93 101 H107 M63 99 L54 95 M137 99 L146 95" fill="none" ${c.line(PLUM)}/></g>`,
  },
  {
    id: 'square', label: 'เหลี่ยม', draw: (c) =>
      `<g><rect x="62" y="87" width="32" height="27" rx="6" fill="${c.accent}" opacity=".14" ${c.line(PLUM)}/><rect x="106" y="87" width="32" height="27" rx="6" fill="${c.accent}" opacity=".14" ${c.line(PLUM)}/><path d="M94 100 H106 M62 96 L53 93 M138 96 L147 93" fill="none" ${c.line(PLUM)}/></g>`,
  },
  {
    id: 'cateye', label: 'แคตอาย', draw: (c) =>
      `<g><path d="M61 91 Q76 84 94 91 L91 111 Q74 117 63 106 Z" fill="${c.accent}" opacity=".15" ${c.line(PLUM)}/><path d="M106 91 Q124 84 139 91 L137 106 Q126 117 109 111 Z" fill="${c.accent}" opacity=".15" ${c.line(PLUM)}/><path d="M94 100 H106 M62 93 L55 88 M138 93 L145 88" fill="none" ${c.line(PLUM)}/></g>`,
  },
  {
    id: 'sun', label: 'กันแดด', draw: (c) =>
      `<g><path d="M62 88 Q78 82 94 89 L91 112 Q75 118 63 108 Z" fill="${PLUM}" ${c.line(PLUM)}/><path d="M106 89 Q122 82 138 88 L137 108 Q125 118 109 112 Z" fill="${PLUM}" ${c.line(PLUM)}/><path d="M69 93 Q77 88 84 91 M113 91 Q121 88 129 93" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".35"/><path d="M94 100 H106 M62 96 L53 93 M138 96 L147 93" fill="none" ${c.line(PLUM)}/></g>`,
  },
  {
    id: 'star', label: 'ดาว', draw: (c) =>
      `<g fill="${PLUM}" ${c.line(PLUM)}><path d="M78 82 l5 11 12 .8 -9 8 3 12 -11 -6 -11 6 3 -12 -9 -8 12 -.8 Z"/><path d="M122 82 l5 11 12 .8 -9 8 3 12 -11 -6 -11 6 3 -12 -9 -8 12 -.8 Z"/></g><path d="M90 100 H110 M63 96 L55 93 M137 96 L145 93" fill="none" ${c.line(PLUM)}/><path d="M73 91 l3 6 M117 91 l3 6" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".32"/>`,
  },
  {
    id: 'heart', label: 'หัวใจ', draw: (c) =>
      `<g fill="${PLUM}" ${c.line(PLUM)}><path d="M78 113 Q61 103 63 92 Q65 84 73 87 Q78 88 78 94 Q78 88 83 87 Q91 84 93 92 Q95 103 78 113 Z"/><path d="M122 113 Q105 103 107 92 Q109 84 117 87 Q122 88 122 94 Q122 88 127 87 Q135 84 137 92 Q139 103 122 113 Z"/></g><path d="M93 100 H107 M63 96 L55 93 M137 96 L145 93" fill="none" ${c.line(PLUM)}/><path d="M69 92 Q72 89 75 92 M113 92 Q116 89 119 92" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".32"/>`,
  },
  {
    id: 'halfrim', label: 'ครึ่งกรอบ', draw: (c) =>
      `<g><g fill="${c.accent}" opacity=".13"><path d="M63 99 Q78 112 93 99 L91 112 Q77 118 65 110 Z"/><path d="M107 99 Q122 112 137 99 L135 110 Q123 118 109 112 Z"/></g><path d="M62 102 Q78 84 94 102 M106 102 Q122 84 138 102 M94 101 H106 M63 100 L54 96 M137 100 L146 96" fill="none" ${c.line(PLUM)}/></g>`,
  },
]

/** Sizes a hat to the head and hair, around the hairline. */
const fit = (part: Part, x: number, y: number): Part => ({
  ...part,
  draw: (c) => `<g transform="translate(100 66) scale(${x} ${y}) translate(-100 -66)">${part.draw(c)}</g>`,
})
const FIT: Record<string, [number, number]> = {
  cap: [1.4, 1.25], beanie: [1.45, 1.25], bucket: [1.4, 1.25], santa: [1.4, 1.25], beret: [1.35, 1.2],
  headband: [1.32, 1], catears: [1.3, 1.25], bunny: [1.25, 1.1], headphones: [1.12, 1.1], crown: [1.2, 1.2],
}

const HAT_SHAPES: Part[] = [
  { id: 'none', label: 'ไม่ใส่', draw: () => '' },
  {
    id: 'cap', label: 'หมวกแก๊ป', draw: (c) =>
      `<g><path d="M55 65 Q57 31 100 29 Q139 31 145 65 Q121 57 100 58 Q77 57 55 65 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M61 61 Q89 50 119 58 Q137 62 151 70 Q126 72 104 67 Q81 66 61 61 Z" fill="${c.shade(c.accent, .15)}" ${c.line(c.accent)}/><path d="M72 45 Q94 33 119 42" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".3"/></g>`,
  },
  {
    id: 'beanie', label: 'บีนนี่', draw: (c) =>
      `<g><path d="M55 64 Q55 24 100 22 Q145 24 145 64 L139 72 H61 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M57 61 Q100 55 143 61 L140 75 Q100 81 60 75 Z" fill="${c.shade(c.accent, .15)}" ${c.line(c.accent)}/><path d="M74 43 Q100 30 126 43 M80 30 Q100 24 120 30" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".28"/></g>`,
  },
  {
    id: 'bucket', label: 'บักเก็ต', draw: (c) =>
      `<g><path d="M61 35 Q100 20 139 35 L145 65 Q100 73 55 65 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M55 63 Q100 72 145 63 L151 73 Q101 83 49 73 Z" fill="${c.shade(c.accent, .15)}" ${c.line(c.accent)}/><path d="M69 40 Q100 31 131 40" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".3"/></g>`,
  },
  {
    id: 'catears', label: 'หูแมว', draw: (c) =>
      `<g><path d="M57 65 Q100 53 143 65" fill="none" stroke="${c.accent}" stroke-width="6" stroke-linecap="round"/><path d="M62 58 L67 28 L87 54 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M113 54 L133 28 L138 58 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M68 49 L70 36 L79 50 M121 50 L130 36 L132 49" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".42"/></g>`,
  },
  {
    id: 'bunny', label: 'หูกระต่าย', draw: (c) =>
      `<g><path d="M67 59 Q55 34 63 14 Q69 7 77 15 Q88 33 84 58 Z" fill="#fff" ${c.line('#e8e8f0')}/><path d="M116 58 Q112 33 123 15 Q131 7 137 14 Q145 34 133 59 Z" fill="#fff" ${c.line('#e8e8f0')}/><path d="M68 51 Q62 32 67 21 Q72 19 77 27 Q82 39 79 52 M121 52 Q118 39 123 27 Q128 19 133 21 Q138 32 132 51" fill="none" stroke="${c.accent}" stroke-width="3" stroke-linecap="round" opacity=".65"/><path d="M61 64 Q100 56 139 64" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" ${c.line('#e8e8f0')}/></g>`,
  },
  {
    id: 'bow', label: 'โบว์', draw: (c) =>
      `<g><path d="M96 46 Q76 22 57 35 Q51 49 70 60 Q84 64 96 55 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M104 46 Q124 22 143 35 Q149 49 130 60 Q116 64 104 55 Z" fill="${c.accent}" ${c.line(c.accent)}/><circle cx="100" cy="51" r="9" fill="${c.shade(c.accent, .15)}" ${c.line(c.accent)}/><path d="M65 42 Q75 37 84 47 M135 42 Q125 37 116 47" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".3"/></g>`,
  },
  {
    id: 'headphones', label: 'หูฟัง', draw: (c) =>
      `<g><path d="M52 96 Q53 31 100 30 Q147 31 148 96" fill="none" stroke="${c.shade(c.accent, .15)}" stroke-width="9" stroke-linecap="round"/><path d="M52 96 Q53 31 100 30 Q147 31 148 96" fill="none" stroke="${c.accent}" stroke-width="6" stroke-linecap="round"/><rect x="39" y="88" width="17" height="32" rx="8" fill="${c.accent}" ${c.line(c.accent)}/><rect x="144" y="88" width="17" height="32" rx="8" fill="${c.accent}" ${c.line(c.accent)}/><path d="M44 97 H51 M149 97 H156" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".35"/></g>`,
  },
  {
    id: 'flower', label: 'ดอกไม้', draw: (c) =>
      `<g><path d="M137 65 Q149 54 156 45" fill="none" stroke="${c.shade(c.hair, .15)}" stroke-width="3" stroke-linecap="round"/><circle cx="148" cy="48" r="6" fill="${c.accent}" ${c.line(c.accent)}/><circle cx="156" cy="53" r="6" fill="${c.accent}" ${c.line(c.accent)}/><circle cx="156" cy="43" r="6" fill="${c.accent}" ${c.line(c.accent)}/><circle cx="147" cy="38" r="6" fill="${c.accent}" ${c.line(c.accent)}/><circle cx="140" cy="45" r="6" fill="${c.accent}" ${c.line(c.accent)}/><circle cx="149" cy="46" r="4.5" fill="#f2c24a" ${c.line('#f2c24a')}/></g>`,
  },
  {
    id: 'crown', label: 'มงกุฎ', draw: (c) =>
      `<g><path d="M72 62 L69 35 L84 47 L100 25 L116 47 L131 35 L128 62 Z" fill="#f2c24a" ${c.line('#f2c24a')}/><path d="M71 59 Q100 65 129 59 L128 69 Q100 74 72 69 Z" fill="${c.shade('#f2c24a', .15)}" ${c.line('#f2c24a')}/><circle cx="100" cy="51" r="3" fill="#fff" opacity=".55"/></g>`,
  },
  {
    id: 'santa', label: 'ซานต้า', draw: (c) =>
      `<g><path d="M58 64 Q65 33 96 28 Q127 25 143 53 Q151 67 139 74 Q125 54 105 53 Q80 52 58 64 Z" fill="#e84d57" ${c.line('#e84d57')}/><path d="M94 29 Q118 20 139 39 Q151 50 144 61" fill="none" stroke="#e84d57" stroke-width="10" stroke-linecap="round"/><circle cx="146" cy="62" r="8" fill="#fff" ${c.line('#e8e8f0')}/><path d="M55 61 Q100 53 145 63 L141 75 Q100 69 59 74 Z" fill="#fff" ${c.line('#e8e8f0')}/></g>`,
  },
  {
    id: 'party', label: 'ปาร์ตี้', draw: (c) =>
      `<g><path d="M75 66 L96 14 Q100 8 104 14 L130 66 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M75 66 Q100 58 130 66 L126 75 Q100 70 79 75 Z" fill="#fff" ${c.line('#e8e8f0')}/><circle cx="100" cy="12" r="6" fill="#f2c24a" ${c.line('#f2c24a')}/><circle cx="96" cy="34" r="3" fill="#fff" opacity=".75"/><circle cx="111" cy="52" r="3" fill="#f2c24a"/><circle cx="94" cy="57" r="3" fill="#fff" opacity=".75"/></g>`,
  },
  {
    id: 'headband', label: 'คาดผม', draw: (c) =>
      `<g><path d="M53 75 Q100 57 147 75 L144 86 Q100 70 56 86 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M68 76 Q100 66 132 76" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".35"/></g>`,
  },
  {
    id: 'beret', label: 'เบเรต์', draw: (c) =>
      `<g><path d="M57 61 Q63 28 99 29 Q132 26 145 52 Q148 62 137 67 Q100 57 61 69 Q54 67 57 61 Z" fill="${c.accent}" ${c.line(c.accent)}/><path d="M98 31 L96 20 Q100 16 104 20 L102 31" fill="${c.shade(c.accent, .15)}" ${c.line(c.accent)}/><path d="M69 49 Q94 35 125 45" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".3"/></g>`,
  },
]

export const HATS: Part[] = HAT_SHAPES.map((part) => (FIT[part.id] ? fit(part, ...FIT[part.id]) : part))
