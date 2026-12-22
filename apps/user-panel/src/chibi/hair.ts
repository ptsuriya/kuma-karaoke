// Hair styles (docs/CHIBI-SPEC.md, layers 2 and 8). Each style has a back
// layer (behind the body) and a front layer (over the face). Every fringe ends
// above y = 80, so the brows stay clear.
import type { DrawCtx } from './core'

export type HairStyle = { id: string; label: string; back: (c: DrawCtx) => string; front: (c: DrawCtx) => string }

const none = () => ''
const fill = (c: DrawCtx, d: string) => `<path d="${d}" fill="${c.hair}" ${c.line(c.hair)}/>`
const dark = (c: DrawCtx, d: string) => `<path d="${d}" fill="${c.hairShade}" ${c.line(c.hairShade)}/>`
/** Strand lines, in the outline's colour. */
const strands = (c: DrawCtx, d: string) => `<path d="${d}" fill="none" ${c.line(c.hair)} opacity=".7"/>`
const shine = `<path d="M58 58 Q68 36 98 33 Q80 42 70 60 Q64 64 58 58 Z" fill="#fff" opacity=".22"/>`
/** The crown from temple to temple, closed by a style's own fringe (right to left). */
const crown = (c: DrawCtx, fringe: string) => fill(c, `M38 104 Q28 22 100 21 Q172 22 162 104 ${fringe} Z`)
const tie = (c: DrawCtx, x: number, y: number) => `<circle cx="${x}" cy="${y}" r="7" fill="${c.accent}" ${c.line(c.accent)}/>`

export const HAIR: HairStyle[] = [
  {
    id: 'short',
    label: 'สั้นหน้าม้า',
    back: none,
    front: (c) =>
      crown(c, 'Q158 90 150 74 Q146 83 137 79 Q136 67 128 58 Q125 76 107 78 Q111 66 105 55 Q97 76 77 78 Q81 66 77 57 Q68 76 53 79 Q46 90 38 104') +
      strands(c, 'M128 58 Q124 46 114 38 M105 55 Q104 44 98 36') + shine,
  },
  {
    id: 'sidepart',
    label: 'แสกข้าง',
    back: none,
    front: (c) =>
      crown(c, 'Q160 88 153 74 Q118 76 80 42 Q76 62 50 77 Q44 90 38 104') +
      strands(c, 'M80 42 Q78 32 82 24 M92 46 Q118 64 150 68 M104 40 Q126 52 152 56') + shine,
  },
  {
    id: 'messy',
    label: 'ตั้งยุ่ง',
    back: none,
    front: (c) =>
      fill(c, 'M40 100 Q30 80 37 64 Q28 59 25 48 Q38 50 45 42 Q43 28 51 16 Q60 27 72 25 Q80 12 96 7 Q96 18 108 21 Q123 10 138 16 Q133 26 143 35 Q156 31 169 39 Q159 47 161 61 Q170 69 171 79 Q161 80 160 100 Q155 86 149 75 Q143 82 134 77 Q132 67 124 60 Q118 77 100 78 Q102 66 96 56 Q88 76 72 78 Q74 68 70 60 Q62 76 52 77 Q46 87 40 100 Z') +
      strands(c, 'M124 60 Q122 48 114 40 M96 56 Q96 44 90 36 M70 60 Q68 50 62 44') + shine,
  },
  {
    id: 'undercut',
    label: 'รองทรง',
    back: none,
    front: (c) =>
      dark(c, 'M44 102 Q38 56 66 38 L71 62 Q56 72 53 102 Z M156 102 Q162 56 134 38 L129 62 Q144 72 147 102 Z') +
      fill(c, 'M54 64 Q34 20 94 15 Q154 9 155 62 Q138 47 112 52 Q82 58 69 70 Q62 59 54 64 Z') +
      strands(c, 'M72 56 Q88 36 128 34 M66 46 Q82 28 112 25') + shine,
  },
  {
    id: 'bob',
    label: 'บ๊อบ',
    back: (c) => dark(c, 'M42 70 Q26 126 41 156 Q60 168 100 166 Q140 168 159 156 Q174 126 158 70 Z'),
    front: (c) =>
      fill(c, 'M42 88 Q25 140 42 162 Q55 169 60 156 Q51 126 56 84 Z M158 88 Q175 140 158 162 Q145 169 140 156 Q149 126 144 84 Z') +
      crown(c, 'Q158 90 151 79 Q126 73 100 76 Q74 73 49 79 Q42 90 38 104') +
      strands(c, 'M82 75 Q80 60 86 48 M116 75 Q120 60 114 48 M100 76 L100 62') + shine,
  },
  {
    id: 'long',
    label: 'ยาวตรง',
    back: (c) =>
      dark(c, 'M40 70 Q27 150 35 214 Q52 226 70 214 L74 150 L126 150 L130 214 Q148 226 165 214 Q173 150 160 70 Z') +
      strands(c, 'M46 130 Q42 176 46 214 M57 150 Q54 186 58 216 M154 130 Q158 176 154 214 M143 150 Q146 186 142 216'),
    front: (c) =>
      fill(c, 'M41 92 Q32 126 40 158 Q50 146 50 120 Q49 100 53 82 Z M159 92 Q168 126 160 158 Q150 146 150 120 Q151 100 147 82 Z') +
      crown(c, 'Q157 88 150 74 Q121 68 100 43 Q79 68 50 74 Q43 88 38 104') +
      strands(c, 'M100 43 L100 24 M112 46 Q128 60 149 65 M88 46 Q72 60 51 65') + shine,
  },
  {
    id: 'wavy',
    label: 'ยาวลอน',
    back: (c) =>
      dark(c, 'M42 70 Q20 96 33 120 Q16 144 31 168 Q19 194 40 213 Q56 224 72 208 L74 150 L126 150 L128 208 Q144 224 160 213 Q181 194 169 168 Q184 144 167 120 Q180 96 158 70 Z') +
      strands(c, 'M46 118 Q36 142 48 164 Q38 188 52 208 M154 118 Q164 142 152 164 Q162 188 148 208'),
    front: (c) =>
      fill(c, 'M42 90 Q28 112 39 130 Q31 146 43 160 Q53 146 49 130 Q56 108 53 82 Z M158 90 Q172 112 161 130 Q169 146 157 160 Q147 146 151 130 Q144 108 147 82 Z') +
      crown(c, 'Q157 90 151 77 Q122 64 118 43 Q86 77 48 74 Q42 90 38 104') +
      strands(c, 'M118 43 Q121 32 116 24 M106 46 Q82 64 52 66 M94 40 Q74 52 50 56') + shine,
  },
  {
    id: 'ponytail',
    label: 'หางม้า',
    back: (c) =>
      fill(c, 'M134 40 Q188 22 187 90 Q186 142 158 172 Q164 134 153 110 Q144 82 128 62 Z') +
      strands(c, 'M152 46 Q176 60 174 100 Q173 128 164 150 M146 62 Q162 78 163 108') + tie(c, 150, 46),
    front: (c) =>
      crown(c, 'Q156 88 149 71 Q140 79 127 76 Q126 63 117 54 Q104 78 75 76 Q80 65 77 56 Q66 74 52 75 Q44 88 38 104') +
      strands(c, 'M117 54 Q124 42 140 36 M77 56 Q90 38 128 30') + shine,
  },
  {
    id: 'twintails',
    label: 'แกละคู่',
    back: (c) =>
      fill(c, 'M54 52 Q6 54 13 116 Q17 162 44 188 Q39 152 50 124 Q60 98 62 74 Z M146 52 Q194 54 187 116 Q183 162 156 188 Q161 152 150 124 Q140 98 138 74 Z') +
      strands(c, 'M40 66 Q22 88 27 122 Q30 146 38 162 M160 66 Q178 88 173 122 Q170 146 162 162'),
    front: (c) =>
      crown(c, 'Q156 88 150 73 Q139 80 126 76 Q125 65 118 57 Q113 75 100 78 Q87 75 82 57 Q75 65 74 76 Q61 80 50 73 Q44 88 38 104') +
      strands(c, 'M100 24 L100 46') + tie(c, 42, 58) + tie(c, 158, 58) + shine,
  },
  {
    id: 'bun',
    label: 'มวยสูง',
    back: none,
    front: (c) =>
      `<circle cx="100" cy="18" r="17" fill="${c.hair}" ${c.line(c.hair)}/>` + strands(c, 'M88 18 Q100 8 112 18 M92 25 Q100 18 108 25') +
      crown(c, 'Q155 84 147 65 Q125 51 100 51 Q75 51 53 65 Q45 84 38 104') +
      strands(c, 'M72 53 Q82 38 94 34 M128 53 Q118 38 106 34 M100 51 L100 36') + shine,
  },
  {
    id: 'curly',
    label: 'หยิกฟู',
    back: none,
    front: (c) => {
      const curls = [[45, 88], [37, 65], [47, 43], [70, 29], [100, 24], [130, 29], [153, 43], [163, 65], [155, 88]]
        .map(([x, y]) => ({ x, y, r: 17 }))
        .concat([[66, 60], [89, 57], [112, 57], [134, 60]].map(([x, y]) => ({ x, y, r: 15 })))
      const draw = (extra: string) => curls.map((k) => `<circle cx="${k.x}" cy="${k.y}" r="${k.r}" fill="${c.hair}" ${extra}/>`).join('')
      return (
        draw(c.line(c.hair)) + draw('') + `<path d="M50 62 Q56 34 100 30 Q144 34 150 62 Z" fill="${c.hair}"/>` +
        strands(c, 'M52 52 Q60 44 68 52 M82 42 Q91 34 100 42 M116 46 Q125 38 134 46 M74 62 Q81 55 88 62 M106 64 Q113 57 120 64 M136 62 Q143 55 150 62') + shine
      )
    },
  },
]
