import type { ThemeColors } from './types'
import { useEffect, useState } from 'react'

// The moving "aquarium" behind the page: bubbles rise and sway, music notes
// swim across. Only transform/opacity animate, it ignores the pointer, and
// it stands still when the phone asks for reduced motion (see index.css).

type Bubble = { left: number; size: number; rise: number; sway: number; delay: number }
type Fish = { top: number; glyph: string; swim: number; delay: number; size: number; flip: boolean }

// Fixed layout, so the scene doesn't jump between renders or reloads.
const BUBBLES: Bubble[] = [
  [4, 16, 19, 4.2], [11, 28, 26, 5.1], [19, 12, 16, 3.6], [27, 22, 23, 4.8],
  [36, 34, 30, 6.0], [45, 14, 18, 3.9], [53, 24, 24, 5.4], [61, 18, 20, 4.4],
  [69, 30, 28, 5.8], [77, 12, 17, 3.7], [85, 22, 22, 4.9], [93, 16, 25, 4.1],
  [8, 20, 33, 5.0], [48, 26, 35, 5.6], [88, 30, 31, 6.2],
].map(([left, size, rise, sway], i) => ({ left, size, rise, sway, delay: -((i * 37) % rise) }))

const FISH: Fish[] = [
  { top: 16, glyph: '♪', swim: 30, delay: -4, size: 38, flip: false },
  { top: 40, glyph: '♫', swim: 40, delay: -21, size: 46, flip: true },
  { top: 62, glyph: '♩', swim: 34, delay: -12, size: 34, flip: false },
  { top: 84, glyph: '♬', swim: 44, delay: -33, size: 42, flip: true },
]

export function Aquarium() {
  return (
    <div className="aquarium" aria-hidden="true">
      {BUBBLES.map((b, i) => (
        <span
          key={`b${i}`}
          className="bubble-rise"
          style={{ left: `${b.left}%`, animationDuration: `${b.rise}s`, animationDelay: `${b.delay}s` }}
        >
          <span
            className="bubble"
            style={{ width: b.size, height: b.size, animationDuration: `${b.sway}s` }}
          />
        </span>
      ))}
      {FISH.map((f, i) => (
        <span
          key={`f${i}`}
          className={`fish-swim${f.flip ? ' fish-back' : ''}`}
          style={{ top: `${f.top}%`, animationDuration: `${f.swim}s`, animationDelay: `${f.delay}s` }}
        >
          <span className="fish" style={{ fontSize: f.size }}>
            {f.glyph}
          </span>
        </span>
      ))}
    </div>
  )
}

export type ThemeChoice = 'auto' | 'light' | 'dark'
const THEME_KEY = 'kuma-guest-theme'

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement
  if (choice === 'auto') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', choice)
}

const NEXT: Record<ThemeChoice, ThemeChoice> = { auto: 'light', light: 'dark', dark: 'auto' }
const LABEL: Record<ThemeChoice, string> = { auto: 'ตามเครื่อง', light: 'สว่าง', dark: 'มืด' }
const ICON: Record<ThemeChoice, string> = { auto: '◐', light: '☀', dark: '☾' }

/** Cycles follow-the-phone → light → dark; the choice is remembered. */
export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme)
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={`ธีม: ${LABEL[choice]} (แตะเพื่อเปลี่ยน)`}
      onClick={() => {
        const next = NEXT[choice]
        setChoice(next)
        applyTheme(next)
        try {
          if (next === 'auto') localStorage.removeItem(THEME_KEY)
          else localStorage.setItem(THEME_KEY, next)
        } catch {
          /* private mode: the choice lasts until reload */
        }
      }}
    >
      <span aria-hidden="true">{ICON[choice]}</span> <span className="toggle-text">{LABEL[choice]}</span>
    </button>
  )
}

/** Matches this page to the TV: the host's stage colours become CSS variables. */
export function applyHostColors(colours: ThemeColors | undefined): void {
  const root = document.documentElement
  if (!colours?.stage || !colours.accent || !colours.primary) {
    delete root.dataset.synced
    return
  }
  root.style.setProperty('--th-stage', colours.stage)
  root.style.setProperty('--th-accent', colours.accent)
  root.style.setProperty('--th-primary', colours.primary)
  root.style.setProperty('--th-bg', colours.bg ?? '#fdf6ec')
  root.style.setProperty('--th-ink', colours.ink ?? '#2a1418')
  root.dataset.synced = '1'
}

const MOTION_KEY = 'kuma-guest-motion'

/** Lets a guest stop the background animation (WCAG 2.2.2), remembered on this phone. */
export function MotionToggle() {
  const [still, setStill] = useState(() => localStorage.getItem(MOTION_KEY) === 'off')
  useEffect(() => {
    document.documentElement.dataset.motion = still ? 'off' : 'on'
    localStorage.setItem(MOTION_KEY, still ? 'off' : 'on')
  }, [still])
  return (
    <button
      type="button"
      className="theme-toggle motion-toggle"
      aria-pressed={still}
      aria-label="หยุดภาพเคลื่อนไหว"
      onClick={() => setStill((value) => !value)}
    >
      {still ? '▶' : '❚❚'}
    </button>
  )
}
