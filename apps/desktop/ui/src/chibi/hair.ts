// Hair styles (docs/CHIBI-SPEC.md, layers 2 and 8). Each style has a back
// layer (behind the body) and a front layer (over the face).
import type { DrawCtx } from './core'

export type HairStyle = { id: string; label: string; back: (c: DrawCtx) => string; front: (c: DrawCtx) => string }

const shine = '<path d="M78 40 Q100 30 122 42" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".25"/>'

export const HAIR: HairStyle[] = [
  {
    id: 'short',
    label: 'สั้น',
    back: (c) => `<path d="M48 76 Q38 96 48 122 L58 140 L60 108 M152 76 Q162 96 152 122 L142 140 L140 108" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 96 Q36 30 100 28 Q164 30 158 96 L148 74 L136 86 L128 64 L112 80 L100 58 L88 80 L72 64 L64 86 L52 74 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M45 72 Q52 48 70 42 L66 70 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'spiky',
    label: 'ตั้ง',
    back: (c) => `<path d="M46 82 L35 112 L52 106 L44 140 L61 124 L60 100 M154 82 L165 112 L148 106 L156 140 L139 124 L140 100" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 94 L50 58 L62 64 L70 34 L82 50 L100 24 L114 50 L132 34 L138 64 L152 58 L158 94 L144 78 L130 86 L118 66 L104 82 L92 62 L78 84 L64 68 L54 84 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M55 59 L70 40 L66 66 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'curtain',
    label: 'แสกกลาง',
    back: (c) => `<path d="M46 72 Q36 112 48 156 L64 168 L64 100 M154 72 Q164 112 152 156 L136 168 L136 100" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 104 Q34 30 100 28 Q166 30 158 104 Q152 86 146 76 Q122 68 101 45 L99 45 Q78 68 54 76 Q48 86 42 104 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M100 30 L100 44" fill="none" ${c.line(c.hair)}/>${shine}`,
  },
  {
    id: 'sidepart',
    label: 'แสกข้าง',
    back: (c) => `<path d="M48 72 Q36 110 50 152 L61 164 L62 104 M152 78 Q162 108 150 138 L140 150 L140 102" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 94 Q42 36 98 28 Q154 30 158 88 L146 78 Q126 48 78 48 L94 60 L78 82 L62 70 L54 88 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M78 48 Q124 44 146 78 L132 84 L116 66 L104 80 L94 60 Z" fill="${c.hairShade}" ${c.line(c.hairShade)}/>${shine}`,
  },
  {
    id: 'bob',
    label: 'บ๊อบ',
    back: (c) => `<path d="M46 70 Q34 118 43 150 Q52 160 68 158 L132 158 Q148 160 157 150 Q166 118 154 70 Z" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 92 Q32 138 42 164 Q52 172 60 162 Q52 128 58 88 Z M158 92 Q168 138 158 164 Q148 172 140 162 Q148 128 142 88 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M42 98 Q38 32 100 28 Q162 32 158 98 L144 88 Q124 82 100 84 Q76 82 56 88 Z" fill="${c.hair}" ${c.line(c.hair)}/>${shine}`,
  },
  {
    id: 'hime',
    label: 'ฮิเมะ',
    back: (c) => `<path d="M48 70 Q38 118 50 198 L64 210 L64 110 M152 70 Q162 118 150 198 L136 210 L136 110" fill="${c.hair}" ${c.line(c.hair)}/><path d="M50 154 L64 166 L64 206 L54 196 Z M150 154 L136 166 L136 206 L146 196 Z" fill="${c.hairShade}"/>`,
    front: (c) => `<path d="M42 92 Q40 34 100 28 Q160 34 158 92 L146 74 L54 74 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M54 74 L146 74 L138 88 L62 88 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'longwavy',
    label: 'ยาวลอน',
    back: (c) => `<path d="M50 72 Q34 118 52 166 Q36 194 56 222 Q72 232 64 194 L70 110 M150 72 Q166 118 148 166 Q164 194 144 222 Q128 232 136 194 L130 110" fill="${c.hair}" ${c.line(c.hair)}/><path d="M48 166 Q58 180 52 198 Q62 204 56 222 M152 166 Q142 180 148 198 Q138 204 144 222" fill="none" ${c.line(c.hairShade)}/>` ,
    front: (c) => `<path d="M42 94 Q38 34 100 28 Q162 34 158 94 L146 78 L134 86 L120 66 L106 82 L94 62 L80 84 L66 68 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M44 62 Q54 42 74 38 L68 70 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'ponytail',
    label: 'หางม้า',
    back: (c) => `<path d="M146 64 Q180 66 170 106 Q184 140 164 182 Q152 188 150 160 Q162 128 150 104 Q142 86 136 78 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M158 84 Q172 108 162 142 L154 154 Q166 116 150 92 Z" fill="${c.hairShade}"/>`,
    front: (c) => `<path d="M42 94 Q40 34 100 28 Q154 30 158 88 L146 76 L134 86 L120 66 L106 82 L94 62 L80 84 L66 68 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M136 58 Q150 62 158 76 L146 82 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'twintails',
    label: 'แกละ',
    back: (c) => `<path d="M56 66 Q22 76 34 116 Q20 154 46 188 Q58 192 56 164 Q44 136 56 102 L68 76 Z M144 66 Q178 76 166 116 Q180 154 154 188 Q142 192 144 164 Q156 136 144 102 L132 76 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M44 100 Q32 128 44 156 M156 100 Q168 128 156 156" fill="none" ${c.line(c.hairShade)}/>` ,
    front: (c) => `<path d="M42 94 Q40 34 100 28 Q160 34 158 94 L146 76 L132 86 L118 66 L104 82 L92 62 L78 84 L64 68 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><circle cx="55" cy="72" r="6" fill="${c.hairShade}" ${c.line(c.hairShade)}/><circle cx="145" cy="72" r="6" fill="${c.hairShade}" ${c.line(c.hairShade)}/>${shine}`,
  },
  {
    id: 'bun',
    label: 'มวย',
    back: (c) => `<path d="M48 82 Q38 114 52 146 L62 154 L62 108 M152 82 Q162 114 148 146 L138 154 L138 108" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<circle cx="100" cy="36" r="23" fill="${c.hair}" ${c.line(c.hair)}/><path d="M44 94 Q42 42 100 34 Q158 42 156 94 L144 78 L130 86 L116 68 L102 82 L88 64 L74 84 L60 70 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M84 34 Q100 20 116 34" fill="none" ${c.line(c.hairShade)}/>${shine}`,
  },
  {
    id: 'twobuns',
    label: 'มวยคู่',
    back: (c) => `<path d="M50 80 Q38 110 52 142 L62 150 L62 108 M150 80 Q162 110 148 142 L138 150 L138 108" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<circle cx="64" cy="40" r="20" fill="${c.hair}" ${c.line(c.hair)}/><circle cx="136" cy="40" r="20" fill="${c.hair}" ${c.line(c.hair)}/><path d="M42 94 Q42 38 100 30 Q158 38 158 94 L146 78 L132 86 L118 66 L104 82 L92 62 L78 84 L64 68 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M52 40 Q64 28 76 40 M124 40 Q136 28 148 40" fill="none" ${c.line(c.hairShade)}/>${shine}`,
  },
  {
    id: 'braid',
    label: 'เปียข้าง',
    back: (c) => `<path d="M148 72 Q164 100 150 124 L164 138 L150 152 L164 166 L150 184 L136 170 L148 154 L136 140 L148 124 L138 104 L136 82 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M150 124 L164 138 L150 152 L136 140 Z M150 152 L164 166 L150 184 L136 170 Z" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 94 Q40 34 100 28 Q160 34 158 90 L146 76 L132 86 L118 66 L104 82 L92 62 L78 84 L64 68 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M136 58 Q150 62 158 78 L146 82 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'afro',
    label: 'ฟูหยิก',
    back: (c) => `<path d="M48 72 Q24 84 38 110 Q22 130 44 150 Q38 174 62 178 L64 108 M152 72 Q176 84 162 110 Q178 130 156 150 Q162 174 138 178 L136 108" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M40 94 Q24 82 40 62 Q30 40 56 38 Q62 18 82 30 Q100 12 118 30 Q138 18 144 38 Q170 40 160 62 Q176 82 160 94 L146 80 L132 86 L118 70 L104 84 L88 68 L74 84 L60 70 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M54 46 Q66 32 80 38 Q72 52 62 58 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'curlyshort',
    label: 'ลอนสั้น',
    back: (c) => `<path d="M48 78 Q36 100 50 120 Q42 140 62 148 L64 108 M152 78 Q164 100 150 120 Q158 140 138 148 L136 108" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 94 Q34 78 48 66 Q40 46 62 44 Q62 26 82 34 Q96 18 110 34 Q132 24 136 44 Q158 46 152 66 Q166 78 158 94 L146 80 L132 88 L118 70 L104 84 L90 68 L76 86 L62 70 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M48 66 Q58 52 70 58 Q64 70 54 76 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'messy',
    label: 'ยุ่ง',
    back: (c) => `<path d="M48 76 L36 106 L52 102 L42 134 L60 120 L62 108 M152 76 L164 106 L148 102 L158 134 L140 120 L138 108" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`,
    front: (c) => `<path d="M42 94 L46 58 L60 62 L64 36 L80 50 L92 26 L106 48 L124 30 L130 54 L150 48 L158 90 L146 78 L134 88 L120 68 L108 84 L94 62 L80 86 L66 70 L54 88 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M46 58 L64 36 L60 66 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'buzz',
    label: 'เกรียน',
    back: () => '',
    front: (c) => `<path d="M48 64 Q54 34 100 30 Q146 34 152 64 L142 58 Q100 48 58 62 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M62 54 Q100 38 138 54 L132 62 Q100 54 68 62 Z" fill="${c.hairShade}"/>${shine}`,
  },
  {
    id: 'undercut',
    label: 'รองทรง',
    back: () => '',
    front: (c) => `<path d="M45 98 Q42 58 68 42 L72 68 Q59 76 55 98 Z M155 98 Q158 58 132 42 L128 68 Q141 76 145 98 Z" fill="${c.hairShade}" ${c.line(c.hairShade)}/><path d="M56 68 Q50 26 104 21 Q152 23 146 68 Q132 55 112 56 Q84 58 72 72 Q66 64 56 68 Z" fill="${c.hair}" ${c.line(c.hair)}/>${shine}`,
  },
  {
    id: 'longlayers',
    label: 'ยาวไล่ชั้น',
    back: (c) => `<path d="M48 70 Q36 118 48 208 L62 222 L66 154 L58 130 L70 108 M152 70 Q164 118 152 208 L138 222 L134 154 L142 130 L130 108" fill="${c.hair}" ${c.line(c.hair)}/><path d="M50 156 L64 170 L62 220 L54 204 Z M150 156 L136 170 L138 220 L146 204 Z" fill="${c.hairShade}"/>`,
    front: (c) => `<path d="M42 94 Q40 34 100 28 Q160 34 158 94 L146 78 L134 86 L120 66 L106 82 L94 62 L80 84 L66 68 L54 86 Z" fill="${c.hair}" ${c.line(c.hair)}/><path d="M44 70 Q54 48 76 40 L68 74 Z" fill="${c.hairShade}"/>${shine}`,
  },
]
