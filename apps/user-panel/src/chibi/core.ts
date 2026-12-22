// The chibi singer: core rig, colours and assembly (docs/CHIBI-SPEC.md).
// Head parts live in the sibling modules; the body is drawn here.
// Same file in apps/user-panel/src/chibi and apps/desktop/ui/src/chibi
// (apps/user-panel/scripts/sync-chibi.mjs copies it).

export type DrawCtx = {
  skin: string
  hair: string
  hairShade: string
  eye: string
  shirt: string
  /** A bright colour for small accessories (bows, headphone cups). */
  accent: string
  shade: (hex: string, amount: number) => string
  /** stroke attributes for an outline in a shade of `fill`. */
  line: (fill: string) => string
}

export type Part = { id: string; label: string; draw: (ctx: DrawCtx) => string }

export const PALETTES = {
  skin: ['ffe3cc', 'f7cfaa', 'eab68c', 'd39a6a', 'a86d45', '7a4a2e', '553222'],
  hair: ['2a1d1a', '4b2e22', '7a4a2c', 'b8763a', 'e0b45a', 'f2dc9a', 'e06a4c', 'c2384f', 'f3a2c4', '9b7cf0', '4f8fe8', '4fbf9a', 'e9e6e1', '8a8f9c'],
  eye: ['5a3a24', '2f2a3a', '3f7fd0', '4aa06a', '9a5ad0', 'd04a6a', 'e0a030', '40b0c0'],
  shirt: ['ff6f91', '4f9dff', '3fbf8f', 'ffc94a', '9a7cf4', '2f3140', 'ffffff', 'ff8a3d'],
  accent: ['ff6f91', '4f9dff', 'ffc94a', '3fbf8f', '9a7cf4', 'ffffff', '2f3140'],
}

export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.replace('#', ''), 16)
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * (1 - amount))))
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(f).map((v) => v.toString(16).padStart(2, '0')).join('')
}

export function makeCtx(c: { skin: string; hair: string; eye: string; shirt: string; accent: string }): DrawCtx {
  const hex = (v: string) => `#${v}`
  return {
    skin: hex(c.skin),
    hair: hex(c.hair),
    hairShade: shade(hex(c.hair), 0.22),
    eye: hex(c.eye),
    shirt: hex(c.shirt),
    accent: hex(c.accent),
    shade,
    line: (fill: string) => `stroke="${shade(fill, 0.35)}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"`,
  }
}

/** Face shapes: the outline of the head, ears behind it. */
export const FACES: Part[] = [
  { id: 'round', label: 'กลม', draw: (c) => face(c, 'M46 94 Q46 40 100 40 Q154 40 154 94 Q154 130 126 146 Q112 154 100 154 Q88 154 74 146 Q46 130 46 94 Z') },
  { id: 'soft', label: 'เหลี่ยมมน', draw: (c) => face(c, 'M48 88 Q48 42 100 42 Q152 42 152 88 L150 118 Q146 142 118 152 L82 152 Q54 142 50 118 Z') },
  { id: 'heart', label: 'หัวใจ', draw: (c) => face(c, 'M46 90 Q46 40 100 40 Q154 40 154 90 Q154 120 128 142 Q112 156 100 158 Q88 156 72 142 Q46 120 46 90 Z') },
  { id: 'long', label: 'ยาว', draw: (c) => face(c, 'M52 86 Q52 36 100 36 Q148 36 148 86 L148 122 Q146 150 100 160 Q54 150 52 122 Z') },
  { id: 'chubby', label: 'แก้มป่อง', draw: (c) => face(c, 'M44 92 Q44 40 100 40 Q156 40 156 92 Q160 128 136 146 Q118 156 100 156 Q82 156 64 146 Q40 128 44 92 Z') },
]

function face(c: DrawCtx, d: string) {
  return `<ellipse cx="46" cy="104" rx="7" ry="10" fill="${c.skin}" ${c.line(c.skin)}/><ellipse cx="154" cy="104" rx="7" ry="10" fill="${c.skin}" ${c.line(c.skin)}/><path d="${d}" fill="${c.skin}" ${c.line(c.skin)}/>`
}

export const LOGOS: Part[] = [
  { id: 'star', label: 'ดาว', draw: () => `<path d="M100 192 l4 8.5 9.5 1 -7 6.4 2 9.3 -8.5 -4.8 -8.5 4.8 2 -9.3 -7 -6.4 9.5 -1 z" fill="#fff" opacity=".92"/>` },
  { id: 'note', label: 'โน้ต', draw: () => `<path d="M103 192 L103 214 M103 192 L113 195" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round" opacity=".92"/><ellipse cx="98" cy="215" rx="6" ry="4.5" fill="#fff" opacity=".92"/>` },
  { id: 'heart', label: 'หัวใจ', draw: () => `<path d="M100 216 Q86 206 89 197 Q92 190 100 197 Q108 190 111 197 Q114 206 100 216 Z" fill="#fff" opacity=".92"/>` },
  // KUMA's own logo joins this list later.
  { id: 'none', label: 'ไม่มี', draw: () => '' },
]

/** The body: shirt, logo, legs, shoes and the two arms (classed for poses). */
function body(c: DrawCtx, logo: Part) {
  const shirtLine = c.line(c.shirt)
  const arm = (x: number, side: 'l' | 'r') =>
    `<g class="ch-arm-${side}"><path d="M${x} 168 L${x} 212" stroke="${shade(c.shirt, 0.35)}" stroke-width="15.2" stroke-linecap="round"/><path d="M${x} 168 L${x} 212" stroke="${c.shirt}" stroke-width="12" stroke-linecap="round"/><circle cx="${x}" cy="218" r="7" fill="${c.skin}" ${c.line(c.skin)}/></g>`
  return `
    <path d="M86 236 L85 276 M114 236 L115 276" stroke="#4a4060" stroke-width="13" stroke-linecap="round"/>
    <ellipse cx="84" cy="282" rx="11" ry="6" fill="#ffffff" ${c.line('#e8e8f0')}/><ellipse cx="116" cy="282" rx="11" ry="6" fill="#ffffff" ${c.line('#e8e8f0')}/>
    <path d="M92 146 L92 160 L108 160 L108 146 Z" fill="${shade(c.skin, 0.12)}"/>
    <path d="M68 170 Q70 154 100 152 Q130 154 132 170 L136 240 Q100 246 64 240 Z" fill="${c.shirt}" ${shirtLine}/>
    <path d="M100 152 Q130 154 132 170 L136 240 Q120 244 106 242 Z" fill="${shade(c.shirt, 0.08)}"/>
    ${logo.draw(c)}
    ${arm(66, 'l')}${arm(134, 'r')}`
}

/** A hand holding a mic to the mouth, shown only in the sing pose. */
function micHand(c: DrawCtx) {
  return `<g class="ch-mic"><path d="M134 168 Q156 160 138 150" stroke="${shade(c.shirt, 0.35)}" stroke-width="15.2" stroke-linecap="round" fill="none"/><path d="M134 168 Q156 160 138 150" stroke="${c.shirt}" stroke-width="12" stroke-linecap="round" fill="none"/><rect x="114" y="140" width="10" height="26" rx="4" transform="rotate(-25 120 154)" fill="#3b3b44"/><circle cx="113" cy="138" r="8.5" fill="#c4c8d0" ${c.line('#c4c8d0')}/><circle cx="128" cy="154" r="7" fill="${c.skin}" ${c.line(c.skin)}/></g>`
}

export type HeadParts = {
  face: Part
  hairBack: Part
  hairFront: Part
  eyes: Part
  brows: Part
  nose: Part
  mouth: Part
  facialHair: Part
  glasses: Part
  hat: Part
}

function cheeks() {
  return `<ellipse cx="66" cy="120" rx="8" ry="4" fill="#ff7f9a" opacity=".35"/><ellipse cx="134" cy="120" rx="8" ry="4" fill="#ff7f9a" opacity=".35"/>`
}

// The fringe is squeezed towards the crown so its tips end above the brows.
export function headMarkup(c: DrawCtx, p: HeadParts) {
  return `<g class="ch-head">${p.face.draw(c)}${cheeks()}<g class="ch-blink">${p.eyes.draw(c)}</g>${p.nose.draw(c)}${p.mouth.draw(c)}${p.facialHair.draw(c)}<g transform="translate(0 4.5) scale(1 .84)">${p.hairFront.draw(c)}</g>${p.brows.draw(c)}${p.glasses.draw(c)}${p.hat.draw(c)}</g>`
}

export function figureMarkup(c: DrawCtx, p: HeadParts, logo: Part) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300" class="ch ch-full">
  <ellipse cx="100" cy="292" rx="46" ry="5" fill="rgba(0,0,0,.28)"/>
  <g class="ch-body">
    <g class="ch-hairback">${p.hairBack.draw(c)}</g>
    ${body(c, logo)}
    ${headMarkup(c, p)}
    ${micHand(c)}
  </g></svg>`
}

export function headSvg(c: DrawCtx, p: HeadParts) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="12 4 176 176" class="ch ch-headonly">${p.hairBack.draw(c)}${headMarkup(c, p)}</svg>`
}
