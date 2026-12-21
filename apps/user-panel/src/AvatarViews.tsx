import { useId, useState } from 'react'
import { AVATAR_PRESETS, MYSTERY_NAME, presetById, type Avatar } from './avatars'
import { NAME_MAX, photoAvatarFromFile, type MicChoice, type Profile } from './profile'

/** A round avatar. No avatar: the name's first letter on a muted circle. */
export function AvatarBadge({
  avatar,
  name,
  size = 28,
}: {
  avatar: Avatar | null | undefined
  name?: string
  size?: number
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.58) }
  if (avatar?.kind === 'photo') {
    return <img className="avatar" style={style} src={avatar.data} alt="" />
  }
  if (avatar?.kind === 'mystery') {
    return (
      <span className="avatar avatar-mystery" style={style} aria-hidden="true">
        ?
      </span>
    )
  }
  const preset = avatar?.kind === 'preset' ? presetById(avatar.id) : undefined
  if (preset) {
    return (
      <span className="avatar" style={{ ...style, background: preset.color }} aria-hidden="true">
        {preset.emoji}
      </span>
    )
  }
  const letter = name ? Array.from(name.trim())[0] ?? '' : ''
  return (
    <span className="avatar avatar-plain" style={{ ...style, fontSize: Math.round(size * 0.45) }} aria-hidden="true">
      {letter && name !== MYSTERY_NAME ? letter.toUpperCase() : '♪'}
    </span>
  )
}

/** "ร้องโดย …" with the singer's avatar, for queue rows. */
export function SingerTag({ name, avatar }: { name: string; avatar?: Avatar | null }) {
  return (
    <span className="tag tag-singer singer-tag">
      <AvatarBadge avatar={avatar} name={name} size={20} />
      <span>ร้องโดย {name}</span>
    </span>
  )
}

function sameAvatar(a: Avatar, b: Avatar): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'preset' && b.kind === 'preset') return a.id === b.id
  if (a.kind === 'photo' && b.kind === 'photo') return a.data === b.data
  return true
}

/** The 12 animals plus "รูปของฉัน", as one radio group. */
export function AvatarPicker({
  value,
  onChange,
  label,
}: {
  value: Avatar
  onChange: (avatar: Avatar) => void
  label: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileId = useId()

  async function onFile(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const avatar = await photoAvatarFromFile(file)
      if (avatar) onChange(avatar)
      else setError('ใช้รูปนี้ไม่ได้ ลองรูปอื่นนะ')
    } catch {
      setError('เปิดรูปไม่ได้ ลองรูปอื่นนะ')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="avatar-grid" role="radiogroup" aria-label={label}>
        {AVATAR_PRESETS.map((preset) => {
          const on = sameAvatar(value, { kind: 'preset', id: preset.id })
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={preset.label}
              className={`avatar-tile${on ? ' is-on' : ''}`}
              onClick={() => onChange({ kind: 'preset', id: preset.id })}
            >
              <AvatarBadge avatar={{ kind: 'preset', id: preset.id }} size={44} />
            </button>
          )
        })}
        <label
          className={`avatar-tile photo-tile${value.kind === 'photo' ? ' is-on' : ''}`}
          role="radio"
          aria-checked={value.kind === 'photo'}
          aria-label="รูปของฉัน"
          htmlFor={fileId}
          tabIndex={-1}
        >
          {value.kind === 'photo' ? <AvatarBadge avatar={value} size={44} /> : <span className="photo-icon" aria-hidden="true">📷</span>}
          <span className="photo-label">{busy ? 'รอแป๊บ…' : 'รูปของฉัน'}</span>
          <input
            id={fileId}
            className="visually-hidden"
            type="file"
            accept="image/*"
           
            disabled={busy}
            onChange={(e) => {
              void onFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
      </div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
    </div>
  )
}

/** The welcome step (first visit) and the "แก้โปรไฟล์" form share this. */
export function ProfileForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: Profile | null
  onSave: (profile: Profile) => void
  onCancel?: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [avatar, setAvatar] = useState<Avatar>(initial?.avatar ?? { kind: 'preset', id: AVATAR_PRESETS[0].id })
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()

  return (
    <section className="panel profile-panel" aria-labelledby="profile-title">
      <h2 className="panel-label" id="profile-title">
        {initial ? 'แก้โปรไฟล์' : 'ยินดีต้อนรับ! ก่อนร้อง บอกชื่อหน่อย'}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!trimmed) {
            setError('ใส่ชื่อก่อนนะ')
            return
          }
          onSave({ name: trimmed.slice(0, NAME_MAX), avatar })
        }}
      >
        <div className="profile-preview">
          <AvatarBadge avatar={avatar} name={trimmed} size={64} />
          <label className="field profile-name">
            <span className="field-label">ชื่อเล่นบนจอ</span>
            <input
              className="input"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              placeholder="เช่น โบว์"
              name="nickname"
              autoComplete="nickname"
              maxLength={NAME_MAX}
            />
          </label>
        </div>
        <div className="field">
          <span className="field-label">เลือกหน้าตา</span>
          <AvatarPicker value={avatar} onChange={setAvatar} label="เลือกหน้าตา" />
        </div>
        {error ? <div className="form-error" role="alert">{error}</div> : null}
        <div className="actions">
          <button type="submit" className="btn-primary">
            {initial ? 'บันทึก' : 'เข้าห้องเลย'}
          </button>
          {onCancel ? (
            <button type="button" className="btn-secondary" onClick={onCancel}>
              ยกเลิก
            </button>
          ) : null}
        </div>
      </form>
    </section>
  )
}

const CHOICES: { id: MicChoice; label: string }[] = [
  { id: 'self', label: 'ฉันเอง' },
  { id: 'other', label: 'คนอื่น' },
  { id: 'mystery', label: 'ไม่ระบุ' },
]

/**
 * "ส่งไมค์ให้": song title left, the singer's avatar right, then who sings.
 * Without a profile (the admin tablet) there is no "ฉันเอง".
 */
export function MicChooser({
  songTitle,
  choice,
  onChoice,
  profile,
  other,
  onOther,
}: {
  songTitle: string | null
  choice: MicChoice
  onChoice: (choice: MicChoice) => void
  profile: Profile | null
  other: { name: string; avatar: Avatar }
  onOther: (other: { name: string; avatar: Avatar }) => void
}) {
  const shown =
    choice === 'mystery'
      ? { name: MYSTERY_NAME, avatar: { kind: 'mystery' } as Avatar }
      : choice === 'self' && profile
        ? profile
        : { name: other.name.trim() || '…', avatar: other.avatar }
  const choices = profile ? CHOICES : CHOICES.filter((entry) => entry.id !== 'self')

  return (
    <div className="mic-box">
      <div className="mic-card">
        <div className="mic-text">
          <div className={`mic-song${songTitle ? '' : ' is-empty'}`} translate="no">
            {songTitle ?? 'ยังไม่ได้เลือกเพลง'}
          </div>
          <div className="mic-to">
            ส่งไมค์ให้ <b translate="no">{shown.name}</b>
          </div>
        </div>
        <AvatarBadge avatar={shown.avatar} name={shown.name} size={56} />
      </div>
      <div className="chip-row mic-choices" role="radiogroup" aria-label="ส่งไมค์ให้">
        {choices.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={choice === entry.id}
            className={`chip${choice === entry.id ? ' is-on' : ''}`}
            onClick={() => onChoice(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {choice === 'other' ? (
        <div className="mic-other">
          <label className="field">
            <span className="field-label">ชื่อคนร้อง</span>
            <input
              className="input"
              value={other.name}
              onChange={(e) => onOther({ ...other, name: e.target.value })}
              placeholder="เช่น พี่หมี"
              name="singer"
              autoComplete="off"
              maxLength={NAME_MAX}
            />
          </label>
          <AvatarPicker value={other.avatar} onChange={(avatar) => onOther({ ...other, avatar })} label="หน้าตาคนร้อง" />
        </div>
      ) : null}
    </div>
  )
}
