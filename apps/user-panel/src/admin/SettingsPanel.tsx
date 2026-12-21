import { useEffect, useRef, useState } from 'react'
import type { HostSettings } from '../types'
import type { SettingValue } from './api'

const THEMES: { id: string; name: string; colours: [string, string] }[] = [
  { id: 'kuma', name: 'KUMA', colours: ['#2A1010', '#EEC65D'] },
  { id: 'christmas', name: 'คริสต์มาส', colours: ['#0F3020', '#F2C14E'] },
  { id: 'newyear', name: 'ปีใหม่', colours: ['#0E1440', '#FFD166'] },
  { id: 'ocean', name: 'ทะเล', colours: ['#08283A', '#8BE6F2'] },
  { id: 'sakura', name: 'ซากุระ', colours: ['#3A1E2B', '#FFC2D4'] },
  { id: 'neon', name: 'ปาร์ตี้นีออน', colours: ['#0D0820', '#FF7AE0'] },
  { id: 'logo', name: 'ตามโลโก้', colours: ['#333333', '#FFFFFF'] },
  { id: 'custom', name: 'กำหนดเอง', colours: ['#333333', '#AAAAAA'] },
]

/**
 * A slider that shows the desktop's value, follows the finger while dragging,
 * and sends only when the finger lifts (one command, not dozens).
 */
function Slider(props: {
  label: string
  value: number | undefined
  min: number
  max: number
  step?: number
  unit?: string
  disabled: boolean
  onCommit: (value: number) => void
}) {
  const { label, value, min, max, step = 1, unit = '%', disabled, onCommit } = props
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? value ?? min
  return (
    <label className="setting-row">
      <span className="setting-label">
        {label} <b>{value === undefined && draft === null ? '–' : `${Math.round(shown)}${unit}`}</b>
      </span>
      <input
        type="range"
        className="setting-range"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled || value === undefined}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
        onKeyUp={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
        onPointerCancel={() => {
          // A drag that turned into a scroll still sends where the thumb ended.
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
        onBlur={() => {
          if (draft !== null) onCommit(draft)
          setDraft(null)
        }}
      />
    </label>
  )
}

function Stepper(props: {
  label: string
  text: string
  canDown: boolean
  canUp: boolean
  disabled: boolean
  onDown: () => void
  onUp: () => void
}) {
  return (
    <div className="setting-row">
      <span className="setting-label">{props.label}</span>
      <div className="pitch-control">
        <button type="button" className="btn-step" disabled={props.disabled || !props.canDown} onClick={props.onDown} aria-label={`ลด${props.label}`}>
          −
        </button>
        <span className="pitch-value">{props.text}</span>
        <button type="button" className="btn-step" disabled={props.disabled || !props.canUp} onClick={props.onUp} aria-label={`เพิ่ม${props.label}`}>
          +
        </button>
      </div>
    </div>
  )
}

/** Tablet admin: change the desktop's sound, look and screen text (G7). */
export function SettingsPanel({
  settings,
  disabled,
  onSet,
}: {
  settings: HostSettings | null | undefined
  disabled: boolean
  onSet: (key: string, value: SettingValue) => void
}) {
  const [banner, setBanner] = useState(settings?.banner ?? '')
  const bannerTouched = useRef(false)
  useEffect(() => {
    if (!bannerTouched.current) setBanner(settings?.banner ?? '')
  }, [settings?.banner])

  if (!settings) {
    return (
      <section className="panel tile tile-playback">
        <h2 className="panel-label">ปรับค่าเครื่อง</h2>
        <div className="empty-state">รอเครื่องคาราโอเกะส่งค่าปัจจุบันมา (ต้องใช้แอป KUMA รุ่นใหม่)</div>
      </section>
    )
  }

  const { source } = settings
  const pitch = settings.pitch ?? 0
  const tempo = settings.tempo
  return (
    <>
      <section className="panel tile tile-playback">
        <div className="panel-head">
          <h2 className="panel-label">การเล่น</h2>
          <span className="queue-count">
            {source === 'midi' ? 'กำลังเล่น MIDI' : source === 'youtube' ? 'กำลังเล่น YouTube' : 'ยังไม่ได้เล่น'}
          </span>
        </div>
        <div className="admin-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={disabled || source === null}
            onClick={() => onSet('paused', !settings.paused)}
          >
            {settings.paused ? 'เล่นต่อ' : 'พักเพลง'}
          </button>
          {source === 'midi' ? (
            <button type="button" className="btn-secondary" disabled={disabled} onClick={() => onSet('guide', !settings.guide)}>
              {settings.guide ? 'ปิดทำนองนำ' : 'เปิดทำนองนำ'}
            </button>
          ) : null}
        </div>
        <Slider label="ความดัง" value={settings.volume} min={0} max={100} disabled={disabled} onCommit={(v) => onSet('volume', v)} />
        <Stepper
          label="คีย์"
          text={pitch > 0 ? `+${pitch}` : String(pitch)}
          canDown={pitch > -6}
          canUp={pitch < 6}
          disabled={disabled || source === null}
          onDown={() => onSet('pitch', pitch - 1)}
          onUp={() => onSet('pitch', pitch + 1)}
        />
        <Stepper
          label="ความเร็ว"
          text={tempo === undefined ? '–' : `${Math.round(tempo * 100)}%`}
          canDown={tempo !== undefined && tempo > 0.7 + 1e-9}
          canUp={tempo !== undefined && tempo < 1.3 - 1e-9}
          disabled={disabled || tempo === undefined}
          onDown={() => tempo !== undefined && onSet('tempo', Math.round((tempo - 0.05) * 100) / 100)}
          onUp={() => tempo !== undefined && onSet('tempo', Math.round((tempo + 0.05) * 100) / 100)}
        />
        {source === 'youtube' ? (
          <Slider label="ตัดเสียงร้อง" value={settings.vocal_cut} min={0} max={100} disabled={disabled} onCommit={(v) => onSet('vocal_cut', v)} />
        ) : null}
      </section>

      {settings.eq_presets.length > 0 ? (
        <section className="panel tile tile-eq">
          <h2 className="panel-label">EQ</h2>
          <div className="chip-row">
            {settings.eq_presets.map((label) => (
              <button
                key={label}
                type="button"
                className={`chip${settings.eq_preset === label ? ' is-on' : ''}`}
                aria-pressed={settings.eq_preset === label}
                disabled={disabled}
                onClick={() => onSet('eq_preset', label)}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel tile tile-midi">
        <h2 className="panel-label">เสียงดนตรี MIDI</h2>
        <Slider label="เสียงก้อง" value={settings.reverb} min={0} max={200} disabled={disabled} onCommit={(v) => onSet('reverb', v)} />
        <Slider label="คอรัส" value={settings.chorus} min={0} max={200} disabled={disabled} onCommit={(v) => onSet('chorus', v)} />
        {settings.drum_kits.length > 0 ? (
          <label className="setting-row">
            <span className="setting-label">ชุดกลอง</span>
            <select
              className="input"
              value={settings.drum_kit === null || settings.drum_kit === undefined ? '' : String(settings.drum_kit)}
              disabled={disabled}
              onChange={(event) => onSet('drum_kit', event.target.value === '' ? null : Number(event.target.value))}
            >
              <option value="">ตามไฟล์เพลง</option>
              {settings.drum_kits.map((kit) => (
                <option key={kit.program} value={kit.program}>
                  {kit.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </section>

      <section className="panel tile tile-theme">
        <h2 className="panel-label">ธีมจอ</h2>
        <div className="chip-row">
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={`chip theme-chip${settings.theme === theme.id ? ' is-on' : ''}`}
              aria-pressed={settings.theme === theme.id}
              disabled={disabled}
              onClick={() => onSet('theme', theme.id)}
            >
              <i style={{ background: `linear-gradient(135deg, ${theme.colours[0]} 50%, ${theme.colours[1]} 50%)` }} />
              {theme.name}
            </button>
          ))}
        </div>
      </section>

      <section className="panel tile tile-banner">
        <h2 className="panel-label">ข้อความบนจอ</h2>
        <form
          className="banner-form"
          onSubmit={(event) => {
            event.preventDefault()
            bannerTouched.current = false
            onSet('banner', banner.trim().slice(0, 80))
          }}
        >
          <input
            className="input"
            aria-label="ข้อความใต้โลโก้บนจอ"
            name="banner"
            value={banner}
            maxLength={80}
            onChange={(event) => {
              bannerTouched.current = true
              setBanner(event.target.value)
            }}
            placeholder="เช่น สวัสดีปีใหม่ 2570"
          />
          <button type="submit" className="btn-secondary" disabled={disabled}>
            ตั้งข้อความ
          </button>
        </form>
      </section>
    </>
  )
}
