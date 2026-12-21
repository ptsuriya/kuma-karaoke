// The singer character: a small full-body figure built from SVG parts. The
// phone makes one (avatar kind "character"), the desktop draws it waving on
// the "ส่งไมค์ให้" screen and as a head in round badges. Keep this file the
// same in apps/user-panel/src and apps/desktop/ui/src: the look travels
// between the two apps as plain option names.

export type CharacterLook = {
  skin: string
  hair: string
  hairColor: string
  eyes: string
  mouth: string
  glasses: string
  shirt: string
  logo: string
  height: string
}

export const LOOK_OPTIONS: { [K in keyof CharacterLook]: string[] } = {
  skin: ['ffe0c4', 'f6c9a0', 'e5a878', 'c98a5a', '9a6240', '6b4230'],
  hair: ['short', 'spiky', 'bob', 'long', 'bun', 'twin', 'cap'],
  hairColor: ['2b1a14', '5a3422', '9a5a2c', 'd9a441', 'e86a4a', 'f2a6c0', '7a6cf0', 'e9e4dc'],
  eyes: ['dot', 'happy', 'sparkle', 'wink'],
  mouth: ['smile', 'grin', 'cat', 'o'],
  glasses: ['none', 'round', 'square', 'sun'],
  shirt: ['ff5c8a', '4aa3ff', '2f2f3a', '57c08a', 'ffcf4a', 'a77bf0', 'ffffff'],
  // KUMA's own logo joins this list later.
  logo: ['star', 'note', 'heart', 'none'],
  height: ['short', 'mid', 'tall'],
}

export const LOOK_LABELS: Record<string, string> = {
  short: 'สั้น', spiky: 'ตั้ง', bob: 'บ๊อบ', long: 'ยาว', bun: 'มวย', twin: 'แกละ', cap: 'หมวก',
  dot: 'ตาจุด', happy: 'ยิ้มตา', sparkle: 'ตาวิ้ง', wink: 'ขยิบตา',
  smile: 'ยิ้ม', grin: 'ยิ้มกว้าง', cat: 'ปากแมว', o: 'โอ้',
  none: 'ไม่มี', round: 'กลม', square: 'เหลี่ยม', sun: 'แว่นดำ',
  star: 'ดาว', note: 'โน้ต', heart: 'หัวใจ', mid: 'กลาง', tall: 'สูง',
}

export const DEFAULT_LOOK: CharacterLook = {
  skin: 'f6c9a0', hair: 'short', hairColor: '2b1a14', eyes: 'happy', mouth: 'smile',
  glasses: 'none', shirt: 'ff5c8a', logo: 'star', height: 'mid',
}

const KEYS = Object.keys(LOOK_OPTIONS) as (keyof CharacterLook)[]

/** Reads a look from untrusted JSON: unknown values fall back to the default part. */
export function parseLook(value: unknown): CharacterLook | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const look = { ...DEFAULT_LOOK }
  for (const key of KEYS) {
    const part = v[key]
    if (typeof part === 'string' && LOOK_OPTIONS[key].includes(part)) look[key] = part
  }
  return look
}

export function randomLook(): CharacterLook {
  const look = { ...DEFAULT_LOOK }
  for (const key of KEYS) {
    const list = LOOK_OPTIONS[key]
    look[key] = list[Math.floor(Math.random() * list.length)]
  }
  return look
}

const INK = '#2a1010'
/** Outline weight: thin enough that a small badge still reads. */
const W = 2.6

function hairBack(h: string, c: string) {
  // Long hair falls behind the shoulders in two locks, never across the chin.
  if (h === 'long')
    return `<path d="M44 96 Q36 150 50 184 L72 184 Q62 150 66 112 Z M156 96 Q164 150 150 184 L128 184 Q138 150 134 112 Z" fill="#${c}" stroke="${INK}" stroke-width="${W}" stroke-linejoin="round"/>`
  if (h === 'bob')
    return `<path d="M42 96 Q38 132 50 142 L66 142 Q60 120 64 104 Z M158 96 Q162 132 150 142 L134 142 Q140 120 136 104 Z" fill="#${c}" stroke="${INK}" stroke-width="${W}" stroke-linejoin="round"/>`
  if (h === 'twin')
    return `<ellipse cx="36" cy="128" rx="12" ry="24" fill="#${c}" stroke="${INK}" stroke-width="${W}"/><ellipse cx="164" cy="128" rx="12" ry="24" fill="#${c}" stroke="${INK}" stroke-width="${W}"/>`
  if (h === 'bun') return `<circle cx="100" cy="32" r="17" fill="#${c}" stroke="${INK}" stroke-width="${W}"/>`
  return ''
}

function hairFront(h: string, c: string, shirt: string) {
  const line = `stroke="${INK}" stroke-width="${W}" stroke-linejoin="round"`
  switch (h) {
    case 'short':
      return `<path d="M40 96 Q40 44 100 40 Q160 44 160 96 Q140 70 112 72 Q100 58 84 74 Q60 70 40 96 Z" fill="#${c}" ${line}/>`
    case 'spiky':
      return `<path d="M40 98 L46 62 L58 72 L64 40 L80 60 L92 30 L104 56 L120 32 L128 62 L142 46 L148 74 L160 98 Q130 74 100 78 Q70 74 40 98 Z" fill="#${c}" ${line}/>`
    case 'bob':
    case 'long':
      return `<path d="M38 104 Q36 42 100 40 Q164 42 162 104 Q150 76 128 74 Q110 66 100 80 Q90 66 72 74 Q50 76 38 104 Z" fill="#${c}" ${line}/>`
    case 'bun':
    case 'twin':
      return `<path d="M40 96 Q42 46 100 42 Q158 46 160 96 Q148 66 100 66 Q52 66 40 96 Z" fill="#${c}" ${line}/>`
    case 'cap':
      return `<path d="M40 88 Q44 38 100 38 Q156 38 160 88 Z" fill="#${shirt}" ${line}/><path d="M96 84 Q140 78 174 92 Q150 98 96 96 Z" fill="#${shirt}" ${line}/>`
  }
  return ''
}

function eyes(e: string) {
  const L = 80
  const R = 120
  const Y = 106
  const arc = (x: number) =>
    `<path d="M${x - 8} ${Y + 2} Q${x} ${Y - 7} ${x + 8} ${Y + 2}" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`
  if (e === 'happy') return arc(L) + arc(R)
  if (e === 'wink')
    return `<g class="ch-blink"><ellipse cx="${L}" cy="${Y}" rx="5.5" ry="7.5" fill="${INK}"/><circle cx="${L + 2}" cy="${Y - 3}" r="2" fill="#fff"/></g>${arc(R)}`
  if (e === 'sparkle')
    return `<g class="ch-blink">${[L, R]
      .map(
        (x) =>
          `<ellipse cx="${x}" cy="${Y}" rx="8.5" ry="10.5" fill="${INK}"/><circle cx="${x + 3}" cy="${Y - 4}" r="3.2" fill="#fff"/><circle cx="${x - 3}" cy="${Y + 4}" r="1.6" fill="#fff"/>`,
      )
      .join('')}</g>`
  return `<g class="ch-blink"><ellipse cx="${L}" cy="${Y}" rx="5" ry="7" fill="${INK}"/><ellipse cx="${R}" cy="${Y}" rx="5" ry="7" fill="${INK}"/></g>`
}

function mouth(m: string) {
  if (m === 'o') return `<ellipse cx="100" cy="130" rx="7" ry="7" fill="#8a2a2a" stroke="${INK}" stroke-width="${W}"/>`
  if (m === 'grin')
    return `<path d="M85 124 Q100 142 115 124 Z" fill="#8a2a2a" stroke="${INK}" stroke-width="${W}" stroke-linejoin="round"/>`
  if (m === 'cat')
    return `<path d="M88 126 Q94 133 100 126 Q106 133 112 126" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`
  return `<path d="M88 126 Q100 137 112 126" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`
}

function glasses(g: string) {
  if (g === 'round')
    return `<g fill="none" stroke="${INK}" stroke-width="${W}"><circle cx="80" cy="106" r="13"/><circle cx="120" cy="106" r="13"/><path d="M93 106 L107 106"/></g>`
  if (g === 'square')
    return `<g fill="rgba(255,255,255,.15)" stroke="${INK}" stroke-width="${W}"><rect x="64" y="96" width="30" height="21" rx="5"/><rect x="106" y="96" width="30" height="21" rx="5"/><path d="M94 104 L106 104"/></g>`
  if (g === 'sun')
    return `<g stroke="${INK}" stroke-width="${W}"><path d="M62 98 L96 98 L92 116 Q80 121 68 116 Z" fill="#1d1d24"/><path d="M104 98 L138 98 L132 116 Q120 121 108 116 Z" fill="#1d1d24"/><path d="M96 101 L104 101" fill="none"/></g>`
  return ''
}

function logo(l: string) {
  const edge = `stroke="${INK}" stroke-width="2" stroke-linejoin="round"`
  if (l === 'star') return `<path d="M100 196 l5 10 11 1 -8 7 3 11 -11 -6 -11 6 3 -11 -8 -7 11 -1 z" fill="#fff" ${edge}/>`
  if (l === 'note')
    return `<path d="M104 194 L104 220 M104 194 L116 198" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round"/><ellipse cx="98" cy="221" rx="7" ry="5" fill="#fff" ${edge}/>`
  if (l === 'heart') return `<path d="M100 222 Q84 210 88 200 Q92 192 100 200 Q108 192 112 200 Q116 210 100 222 Z" fill="#fff" ${edge}/>`
  return ''
}

function head(look: CharacterLook) {
  const skin = `fill="#${look.skin}" stroke="${INK}" stroke-width="${W}"`
  return `<g class="ch-head">${hairBack(look.hair, look.hairColor)}
    <ellipse cx="37" cy="108" rx="7.5" ry="10.5" ${skin}/><ellipse cx="163" cy="108" rx="7.5" ry="10.5" ${skin}/>
    <path d="M40 100 Q40 46 100 44 Q160 46 160 100 Q160 150 100 152 Q40 150 40 100 Z" ${skin}/>
    <ellipse cx="66" cy="124" rx="8.5" ry="4.5" fill="#ff8aa0" opacity=".5"/><ellipse cx="134" cy="124" rx="8.5" ry="4.5" fill="#ff8aa0" opacity=".5"/>
    ${eyes(look.eyes)}${mouth(look.mouth)}${glasses(look.glasses)}${hairFront(look.hair, look.hairColor, look.shirt)}</g>`
}

/**
 * The character as an SVG string. "head" crops to the face for round badges;
 * "full" is the whole figure, its limbs classed so CSS can pose it
 * (.ch-arm-l, .ch-arm-r turn at the shoulders, .ch-body at the feet). .ch-mic,
 * a hand holding a mic to the mouth, is drawn last; hide it unless singing.
 */
export function characterSvg(look: CharacterLook, view: 'head' | 'full' = 'full'): string {
  if (view === 'head') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="22 24 156 156" class="ch ch-headonly">${head(look)}</svg>`
  }
  const legs = { short: 18, mid: 26, tall: 36 }[look.height] ?? 26
  const lift = 36 - legs
  const limb = `stroke="${INK}" stroke-width="${W}"`
  const arm = (x: number, side: 'l' | 'r') =>
    `<g class="ch-arm-${side}"><path d="M${x} 168 L${x} 214" stroke="${INK}" stroke-width="${16 + W * 2}" stroke-linecap="round"/><path d="M${x} 168 L${x} 214" stroke="#${look.shirt}" stroke-width="16" stroke-linecap="round"/><circle cx="${x}" cy="220" r="8.5" fill="#${look.skin}" ${limb}/></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300" class="ch ch-full">
  <ellipse cx="100" cy="292" rx="52" ry="6" fill="rgba(0,0,0,.3)"/>
  <g class="ch-body"><g transform="translate(0 ${lift})">
    <rect x="79" y="238" width="17" height="${legs + 18}" rx="7" fill="#3a2b4a" ${limb}/>
    <rect x="104" y="238" width="17" height="${legs + 18}" rx="7" fill="#3a2b4a" ${limb}/>
    <ellipse cx="86" cy="${256 + legs}" rx="13" ry="7" fill="#fff" ${limb}/>
    <ellipse cx="114" cy="${256 + legs}" rx="13" ry="7" fill="#fff" ${limb}/>
    <path d="M66 172 Q66 156 100 154 Q134 156 134 172 L138 244 Q100 252 62 244 Z" fill="#${look.shirt}" ${limb} stroke-linejoin="round"/>
    ${logo(look.logo)}
    ${arm(66, 'l')}${arm(134, 'r')}
    ${head(look)}
    <g class="ch-mic">
      <path d="M134 168 Q156 160 138 150" stroke="${INK}" stroke-width="${16 + W * 2}" stroke-linecap="round" fill="none"/>
      <path d="M134 168 Q156 160 138 150" stroke="#${look.shirt}" stroke-width="16" stroke-linecap="round" fill="none"/>
      <rect x="114" y="140" width="11" height="28" rx="4" transform="rotate(-25 120 154)" fill="#3b3b44" ${limb}/>
      <circle cx="113" cy="138" r="9" fill="#bfc3cc" ${limb}/>
      <circle cx="128" cy="154" r="8" fill="#${look.skin}" ${limb}/>
    </g>
  </g></g></svg>`
}
