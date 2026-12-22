// The chibi singer: what a look is, how to read one safely, and how to draw it.
// A look is part ids and palette colours only, so it is small and safe to
// inline as SVG (unknown values fall back to the defaults).
import { FACES, LOGOS, PALETTES, figureMarkup, headSvg, makeCtx, type HeadParts, type Part } from './core'
import { BROWS, EYES } from './eyes'
import { HAIR } from './hair'
import { GLASSES, HATS } from './headwear'
import { FACIAL_HAIR, MOUTHS, NOSES } from './mouth'

export type ChibiLook = {
  face: string
  hair: string
  eyes: string
  brows: string
  nose: string
  mouth: string
  facialHair: string
  glasses: string
  hat: string
  logo: string
  skinColor: string
  hairColor: string
  eyeColor: string
  shirtColor: string
  accentColor: string
}

const asParts = (list: { id: string; label: string }[]) => list

/** Every choice in the maker, in the order the tabs show them. */
export const CHOICES = {
  face: asParts(FACES),
  hair: asParts(HAIR),
  eyes: asParts(EYES),
  brows: asParts(BROWS),
  nose: asParts(NOSES),
  mouth: asParts(MOUTHS),
  facialHair: asParts(FACIAL_HAIR),
  glasses: asParts(GLASSES),
  hat: asParts(HATS),
  logo: asParts(LOGOS),
}

export const COLOURS = {
  skinColor: PALETTES.skin,
  hairColor: PALETTES.hair,
  eyeColor: PALETTES.eye,
  shirtColor: PALETTES.shirt,
  accentColor: PALETTES.accent,
}

export const DEFAULT_LOOK: ChibiLook = {
  face: FACES[0].id,
  hair: HAIR[0].id,
  eyes: EYES[0].id,
  brows: BROWS[0].id,
  nose: NOSES[0].id,
  mouth: MOUTHS[0].id,
  facialHair: FACIAL_HAIR[0].id,
  glasses: GLASSES[0].id,
  hat: HATS[0].id,
  logo: LOGOS[0].id,
  skinColor: PALETTES.skin[1],
  hairColor: PALETTES.hair[0],
  eyeColor: PALETTES.eye[0],
  shirtColor: PALETTES.shirt[0],
  accentColor: PALETTES.accent[0],
}

type PartKey = keyof typeof CHOICES
type ColourKey = keyof typeof COLOURS
const PART_KEYS = Object.keys(CHOICES) as PartKey[]
const COLOUR_KEYS = Object.keys(COLOURS) as ColourKey[]

/** Reads a look from untrusted JSON. Null when it is not an object at all. */
export function parseChibi(value: unknown): ChibiLook | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const look = { ...DEFAULT_LOOK }
  for (const key of PART_KEYS) {
    const id = v[key]
    if (typeof id === 'string' && CHOICES[key].some((part) => part.id === id)) look[key] = id
  }
  for (const key of COLOUR_KEYS) {
    const colour = v[key]
    if (typeof colour === 'string' && COLOURS[key].includes(colour)) look[key] = colour
  }
  return look
}

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]

/** A random look. Glasses, hats and facial hair are rarer, so most results are a clean face. */
export function randomChibi(): ChibiLook {
  const look = { ...DEFAULT_LOOK }
  for (const key of PART_KEYS) look[key] = pick(CHOICES[key]).id
  for (const key of COLOUR_KEYS) look[key] = pick(COLOURS[key])
  if (Math.random() < 0.6) look.glasses = 'none'
  if (Math.random() < 0.5) look.hat = 'none'
  if (Math.random() < 0.8) look.facialHair = 'none'
  return look
}

function find<T extends { id: string }>(list: T[], id: string): T {
  return list.find((part) => part.id === id) ?? list[0]
}

function parts(look: ChibiLook): { head: HeadParts; logo: Part } {
  const hair = find(HAIR, look.hair)
  return {
    head: {
      face: find(FACES, look.face),
      hairBack: { id: hair.id, label: hair.label, draw: hair.back },
      hairFront: { id: hair.id, label: hair.label, draw: hair.front },
      eyes: find(EYES, look.eyes),
      brows: find(BROWS, look.brows),
      nose: find(NOSES, look.nose),
      mouth: find(MOUTHS, look.mouth),
      facialHair: find(FACIAL_HAIR, look.facialHair),
      glasses: find(GLASSES, look.glasses),
      hat: find(HATS, look.hat),
    },
    logo: find(LOGOS, look.logo),
  }
}

/**
 * The character as SVG markup. "head" is the face for round badges; "full"
 * is the whole figure, classed for poses (.ch-arm-l/.ch-arm-r turn at the
 * shoulders, .ch-body at the feet, .ch-head at the neck, .ch-mic is the hand
 * with a mic, hidden unless singing).
 */
export function chibiSvg(look: ChibiLook, view: 'head' | 'full' = 'full'): string {
  const ctx = makeCtx({
    skin: look.skinColor,
    hair: look.hairColor,
    eye: look.eyeColor,
    shirt: look.shirtColor,
    accent: look.accentColor,
  })
  const { head, logo } = parts(look)
  return view === 'head' ? headSvg(ctx, head) : figureMarkup(ctx, head, logo)
}

/**
 * The singer nobody named: the same figure as a dark silhouette with a "?" on
 * the face, so it takes the same poses.
 */
export function mysterySvg(view: 'head' | 'full' = 'full'): string {
  const { head, logo } = parts({ ...DEFAULT_LOOK, logo: 'none' })
  const ctx = makeCtx({ skin: '000000', hair: '000000', eye: '000000', shirt: '000000', accent: '000000' })
  // Single quotes keep the mark out of the recolouring below.
  const mark: Part = {
    id: 'mark',
    label: '?',
    draw: () => `<text x='100' y='124' text-anchor='middle' font-size='72' font-weight='800' font-family='Kanit, sans-serif' fill='#ffd75e'>?</text>`,
  }
  const svg = view === 'head' ? headSvg(ctx, { ...head, hat: mark }) : figureMarkup(ctx, { ...head, hat: mark }, logo)
  return svg.replace(/(fill|stroke)="#[0-9a-f]+"/gi, '$1="#1b1426"').replace(/ opacity="[^"]*"/g, '')
}
