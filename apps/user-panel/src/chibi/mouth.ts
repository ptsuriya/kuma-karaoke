// Mouths, noses and facial hair (docs/CHIBI-SPEC.md, layer 7).
import type { Part } from './core'

const lip = '#b13a4a'
const inside = '#7a2232'
const tongue = '#ff8a9a'

export const MOUTHS: Part[] = [
  { id: 'smile', label: 'ยิ้ม', draw: () => `<path d="M92 129 Q100 135 108 129" fill="none" stroke="${lip}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'grin', label: 'ยิ้มกว้าง', draw: () => `<path d="M89 128 Q100 140 111 128 Q100 135 89 128 Z" fill="${inside}" stroke="${inside}" stroke-width="1.6" stroke-linejoin="round"/><path d="M92 129 Q100 133 108 129 L107 131 Q100 134 93 131 Z" fill="#fff" opacity=".9"/>` },
  { id: 'open', label: 'อ้าปาก', draw: () => `<ellipse cx="100" cy="130" rx="8" ry="7" fill="${inside}" stroke="${inside}" stroke-width="1.6"/><path d="M94 132 Q100 136 106 132 Q105 136 100 137 Q95 136 94 132 Z" fill="${tongue}"/>` },
  { id: 'cat', label: 'แมว', draw: () => `<path d="M88 128 Q92 133 96 128 Q100 133 104 128 Q108 133 112 128" fill="none" stroke="${lip}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` },
  { id: 'tongue', label: 'แลบลิ้น', draw: () => `<path d="M91 128 Q100 133 109 128" fill="none" stroke="${lip}" stroke-width="2.6" stroke-linecap="round"/><path d="M96 130 Q100 133 104 130 L104 137 Q100 140 96 137 Z" fill="${tongue}" stroke="${lip}" stroke-width="1.6" stroke-linejoin="round"/>` },
  { id: 'smirk', label: 'ยิ้มมุมปาก', draw: () => `<path d="M91 132 Q101 133 110 127" fill="none" stroke="${lip}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'o', label: 'โอ', draw: () => `<ellipse cx="100" cy="130" rx="4.5" ry="5.5" fill="${inside}" stroke="${lip}" stroke-width="1.6"/>` },
  { id: 'fang', label: 'เขี้ยว', draw: () => `<path d="M91 129 Q100 136 109 129" fill="none" stroke="${lip}" stroke-width="2.6" stroke-linecap="round"/><path d="M105 131 L108 131 L106.5 135 Z" fill="#fff" stroke="${inside}" stroke-width="1" stroke-linejoin="round"/>` },
  { id: 'laugh', label: 'หัวเราะ', draw: () => `<path d="M88 127 Q100 143 112 127 L112 133 Q100 142 88 133 Z" fill="${inside}" stroke="${inside}" stroke-width="1.6" stroke-linejoin="round"/><path d="M94 135 Q100 139 106 135 Q104 140 100 140 Q96 140 94 135 Z" fill="${tongue}"/>` },
  { id: 'pout', label: 'ปากจู๋', draw: () => `<path d="M92 131 Q96 127 100 130 Q104 127 108 131 Q104 134 100 132 Q96 134 92 131 Z" fill="${tongue}" stroke="${lip}" stroke-width="1.6" stroke-linejoin="round"/>` },
  { id: 'flat', label: 'นิ่ง', draw: () => `<path d="M92 130 L108 130" fill="none" stroke="${lip}" stroke-width="2.6" stroke-linecap="round"/>` },
  { id: 'wavy', label: 'กังวล', draw: () => `<path d="M89 130 Q92 127 95 130 Q98 133 101 130 Q104 127 107 130 Q110 133 112 130" fill="none" stroke="${lip}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` },
]

export const NOSES: Part[] = [
  { id: 'dot', label: 'จุด', draw: (c) => `<circle cx="100" cy="118" r="1.8" fill="${c.shade(c.skin, 0.35)}"/>` },
  { id: 'line', label: 'ขีด', draw: (c) => `<path d="M101 115 Q98 118 101 120 Q103 121 104 119" fill="none" stroke="${c.shade(c.skin, 0.35)}" stroke-width="1.8" stroke-linecap="round"/>` },
  { id: 'round', label: 'กลม', draw: (c) => `<ellipse cx="100" cy="118" rx="3" ry="2.3" fill="${c.shade(c.skin, 0.28)}"/>` },
  { id: 'none', label: 'ไม่มี', draw: () => '' },
]

export const FACIAL_HAIR: Part[] = [
  { id: 'none', label: 'ไม่มี', draw: () => '' },
  { id: 'moustache', label: 'หนวด', draw: (c) => `<path d="M99 125 Q94 121 89 125 Q92 128 97 128 Q100 127 100 126 Q100 127 103 128 Q108 128 111 125 Q106 121 101 125 Q100 126 99 125 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M91 125 Q94 123 97 126" fill="none" stroke="${c.hairShade}" stroke-width="1.6" stroke-linecap="round"/>` },
  { id: 'goatee', label: 'เคราคาง', draw: (c) => `<path d="M96 137 Q100 140 104 137 L103 146 Q100 149 97 146 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M98 139 L100 146 L102 139" fill="none" stroke="${c.hairShade}" stroke-width="1.6" stroke-linecap="round"/>` },
  { id: 'stubble', label: 'ตอหนวด', draw: (c) => `<g fill="${c.hairShade}" opacity=".38"><circle cx="89" cy="137" r="1.5"/><circle cx="94" cy="140" r="1.5"/><circle cx="100" cy="142" r="1.5"/><circle cx="106" cy="140" r="1.5"/><circle cx="111" cy="137" r="1.5"/></g>` },
  { id: 'beard', label: 'เคราสั้น', draw: (c) => `<path d="M84 137 Q88 148 100 152 Q112 148 116 137 Q113 150 100 156 Q87 150 84 137 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M89 143 Q94 150 100 151 Q106 150 111 143" fill="none" stroke="${c.hairShade}" stroke-width="1.8" stroke-linecap="round"/>` },
]
