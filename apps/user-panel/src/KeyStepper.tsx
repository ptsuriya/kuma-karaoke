import { useEffect, useRef, useState } from 'react'

const KEY_MIN = -6
const KEY_MAX = 6
/** Fast taps become one command. */
const SEND_AFTER_MS = 300
/** How long to trust the tap before showing the karaoke machine's own value again. */
const TRUST_MS = 8000

export function keyText(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

/**
 * Key − / + that answers at once. The number follows the finger; the command
 * goes out when the taps stop, and the machine's value takes over once it
 * agrees, or after a while if it never does.
 */
export function KeyStepper({
  value,
  disabled = false,
  onSend,
  label = 'คีย์',
}: {
  /** What the machine (or the form) says now. */
  value: number
  disabled?: boolean
  /** Rejecting puts the old value back. */
  onSend: (value: number) => Promise<unknown>
  label?: string
}) {
  const [wanted, setWanted] = useState<number | null>(null)
  const sendTimer = useRef(0)
  const trustTimer = useRef(0)
  const latest = useRef<number | null>(null)
  const shown = wanted ?? value

  useEffect(
    () => () => {
      window.clearTimeout(sendTimer.current)
      window.clearTimeout(trustTimer.current)
    },
    [],
  )
  // The machine caught up with the last tap.
  useEffect(() => {
    if (latest.current === value) {
      latest.current = null
      window.clearTimeout(trustTimer.current)
      setWanted(null)
    }
  }, [value])

  function letGo(sent: number) {
    if (latest.current !== sent) return
    latest.current = null
    setWanted(null)
  }

  function step(by: number) {
    const next = Math.max(KEY_MIN, Math.min(KEY_MAX, (latest.current ?? value) + by))
    latest.current = next
    setWanted(next)
    window.clearTimeout(sendTimer.current)
    window.clearTimeout(trustTimer.current)
    sendTimer.current = window.setTimeout(() => {
      trustTimer.current = window.setTimeout(() => letGo(next), TRUST_MS)
      onSend(next).catch(() => letGo(next))
    }, SEND_AFTER_MS)
  }

  return (
    <div className="key-stepper" role="group" aria-label={label}>
      <button type="button" className="btn-step" aria-label={`ลด${label}`} disabled={disabled || shown <= KEY_MIN} onClick={() => step(-1)}>
        −
      </button>
      <span className="pitch-value" aria-live="polite">
        <small>{label}</small> {keyText(shown)}
      </span>
      <button type="button" className="btn-step" aria-label={`เพิ่ม${label}`} disabled={disabled || shown >= KEY_MAX} onClick={() => step(1)}>
        +
      </button>
    </div>
  )
}
