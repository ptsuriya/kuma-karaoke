import { useState } from 'react'
import type { QueueItem } from '../types'
import { useSnapshot } from '../useSnapshot'
import { useMyRequests } from '../useRequests'
import { RequestSection } from '../App'
import { SingerTag } from '../AvatarViews'
import { AdminApiError, adminLogin, loadAdminToken, saveAdminToken, sendHostCommand, type AdminCommand, type SettingValue } from './api'
import { SettingsPanel } from './SettingsPanel'
import { TabBar } from '../TabBar'

type AdminTab = 'play' | 'queue' | 'ask' | 'more'

type AdminIntent =
  | { type: 'skip' }
  | { type: 'remove'; requestId: string }
  | { type: 'move'; requestId: string; toIndex: number }
  | { type: 'setting'; key: string; value: SettingValue }

function withQueueVersion(intent: AdminIntent, expectedQueueVersion: number): AdminCommand {
  switch (intent.type) {
    case 'skip':
      return { type: 'skip', expectedQueueVersion }
    case 'remove':
      return { type: 'remove', requestId: intent.requestId, expectedQueueVersion }
    case 'move':
      return { type: 'move', requestId: intent.requestId, toIndex: intent.toIndex, expectedQueueVersion }
    case 'setting':
      return { type: 'setting', key: intent.key, value: intent.value, expectedQueueVersion }
  }
}

function AdminRow({
  item,
  index,
  queueLength,
  busy,
  onCommand,
}: {
  item: QueueItem
  index: number
  queueLength: number
  busy: boolean
  onCommand: (intent: AdminIntent) => void
}) {
  const requestId = item.request_id
  return (
    <li className="queue-row admin-row">
      <div className="queue-index">{index + 1}</div>
      <div className="queue-meta">
        <div className="queue-title">{item.title}</div>
        {item.artist ? <div className="queue-artist">{item.artist}</div> : null}
        {item.singer_name ? <div className="queue-tags"><SingerTag name={item.singer_name} avatar={item.avatar} /></div> : null}
        <div className="admin-actions">
          <button
            type="button"
            className="btn-secondary"
            aria-label={`เลื่อน ${item.title} ขึ้น`}
            disabled={busy || !requestId || index === 0}
            onClick={() => requestId && onCommand({ type: 'move', requestId, toIndex: index - 1 })}
          >
            ↑
          </button>
          <button
            type="button"
            className="btn-secondary"
            aria-label={`เลื่อน ${item.title} ลง`}
            disabled={busy || !requestId || index >= queueLength - 1}
            onClick={() => requestId && onCommand({ type: 'move', requestId, toIndex: index + 1 })}
          >
            ↓
          </button>
          <button
            type="button"
            className="btn-secondary btn-danger"
            disabled={busy || !requestId}
            onClick={() => {
              if (requestId && window.confirm(`ลบ "${item.title}" ออกจากคิว?`)) onCommand({ type: 'remove', requestId })
            }}
          >
            ลบ
          </button>
        </div>
      </div>
    </li>
  )
}

function PinLogin({ code, onToken }: { code: string; onToken: (token: string) => void }) {
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function submit() {
    if (busy || !/^\d{4,8}$/.test(pin)) return
    setBusy(true)
    setFailure(null)
    try {
      onToken(await adminLogin(code, pin))
    } catch (err) {
      setFailure(err instanceof AdminApiError ? err.message : 'เชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง')
      setPin('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <form
        className="pin-login"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <label className="field-label" htmlFor="admin-pin">
          PIN ผู้ดูแล (ตัวเลข 4-8 หลัก)
        </label>
        <input
          id="admin-pin"
          className="input"
          inputMode="numeric"
          type="password"
          autoComplete="off"
          maxLength={8}
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 8))}
        />
        <button type="submit" className="btn-primary" disabled={busy || pin.length < 4}>
          {busy ? 'กำลังตรวจ…' : 'เข้าสู่ระบบ'}
        </button>
        {failure ? <div className="form-error" role="alert">{failure}</div> : null}
        <p className="empty-state">ขอ PIN จากโฮสต์ หรือสแกน QR Code ผู้ดูแลจากหน้าตั้งค่าโฮสต์</p>
      </form>
    </section>
  )
}

export function AdminApp({ code, token: hashToken }: { code: string; token: string | null }) {
  const [pinToken, setPinToken] = useState<string | null>(() => loadAdminToken(code))
  const token = hashToken ?? pinToken
  const { snapshot, loading, error, offline } = useSnapshot(code)
  // The admin can request songs too, with the same form as guests.
  const { guestId, refresh } = useMyRequests(code)
  const [tab, setTab] = useState<AdminTab>('play')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const expectedQueueVersion = snapshot?.queue_version ?? 0
  const held = snapshot?.settings?.hold === true
  const canSend = !!token && !!snapshot && !busy

  async function run(intent: AdminIntent) {
    // A key tap may land while another command is on its way: let it through.
    if (!token || !snapshot || (busy && intent.type !== 'setting')) throw new Error('busy')
    setBusy(true)
    setFailure(null)
    setNotice(null)
    try {
      await sendHostCommand({
        code,
        token,
        command: withQueueVersion(intent, expectedQueueVersion),
      })
      setNotice('ส่งคำสั่งแล้ว')
      window.setTimeout(() => setNotice((current) => (current === 'ส่งคำสั่งแล้ว' ? null : current)), 2000)
    } catch (err) {
      if (!hashToken && err instanceof AdminApiError && err.status === 401) {
        // The PIN token expired or the host changed the PIN: ask again.
        saveAdminToken(code, null)
        setPinToken(null)
      }
      setFailure(
        err instanceof AdminApiError && err.status === 409
          ? 'คิวเพิ่งเปลี่ยน ลองกดอีกครั้ง'
          : err instanceof AdminApiError && err.status === 401
            ? 'หมดเวลาเข้าระบบ ใส่ PIN อีกครั้ง'
            : 'ส่งคำสั่งไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง',
      )
      window.setTimeout(() => setFailure(null), 5000)
      throw err
    } finally {
      setBusy(false)
    }
  }

  // Failures already show in the toast.
  const send = (intent: AdminIntent) => void run(intent).catch(() => undefined)

  return (
    <div className={`app app-admin${token ? ' has-tabs' : ''}`}>
      <header className="app-header">
        <p className="brand">KUMA Karaoke</p>
        <h1 className="visually-hidden">จัดการคิวและเครื่อง</h1>
        <p className="session-code">ผู้ดูแล · รหัสห้อง: {code}</p>
      </header>

      {offline ? <div className="offline-banner" role="status">ออฟไลน์ - กำลังเชื่อมต่อใหม่…</div> : null}

      {!token ? (
        <PinLogin
          code={code}
          onToken={(next) => {
            saveAdminToken(code, next)
            setPinToken(next)
          }}
        />
      ) : null}

      {token && loading && !snapshot ? (
        <section className="panel">
          <div className="empty-state">กำลังโหลดคิวเพลง…</div>
        </section>
      ) : null}

      {token && error && !snapshot && !loading ? (
        <section className="panel">
          <div className="empty-state">เชื่อมต่อไม่ได้ กรุณาลองใหม่อีกครั้ง</div>
        </section>
      ) : null}

      {/* A toast at the bottom, so taps never land on a page that just moved. */}
      {notice ? <div className="form-notice admin-toast" role="status">{notice}</div> : null}
      {failure ? <div className="form-error admin-toast" role="alert">{failure}</div> : null}

      <div className="bento" data-tab={tab}>
      {token && snapshot ? (
        <section className="panel tile tile-now">
          <div className="panel-head">
            <h2 className="panel-label">กำลังเล่น</h2>
            {held ? <span className="queue-count held-badge">พักคิวอยู่</span> : null}
          </div>
          {snapshot.now_playing ? (
            <div className="admin-now">
              <div className="queue-meta">
                <div className="queue-title">{snapshot.now_playing.title}</div>
                {snapshot.now_playing.singer_name ? (
                  <div className="queue-tags">
                    <SingerTag name={snapshot.now_playing.singer_name} avatar={snapshot.now_playing.avatar} />
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={!canSend}
                onClick={() => {
                  if (window.confirm(`ข้ามเพลง "${snapshot.now_playing?.title}" ที่กำลังเล่น?`)) send({ type: 'skip' })
                }}
              >
                ข้ามเพลงนี้
              </button>
            </div>
          ) : (
            <div className="empty-state">{held ? 'พักคิวอยู่ที่หน้าแรก' : 'ยังไม่มีเพลงที่กำลังเล่น'}</div>
          )}
          <button
            type="button"
            className={held ? 'btn-primary hold-btn' : 'btn-secondary hold-btn'}
            disabled={!canSend}
            aria-pressed={held}
            onClick={() => send({ type: 'setting', key: 'hold', value: !held })}
          >
            {held ? '▶ เล่นคิวต่อ' : '⏸ พักคิวหลังจบเพลงนี้'}
          </button>
          <p className="hold-note">
            {held
              ? `จอทีวีอยู่ที่หน้าแรก คิวที่รออยู่ ${snapshot.queue.length} เพลงยังเก็บไว้ครบ`
              : 'เพลงนี้จะร้องจนจบ แล้วจอกลับไปหน้าแรก คิวที่เหลือเก็บไว้ก่อน'}
          </p>
        </section>
      ) : null}

      {token ? (
        <div className="tile tile-request">
          <RequestSection code={code} guestId={guestId} onSubmitted={refresh} />
        </div>
      ) : null}

      {token && snapshot ? (
        <section className="panel tile tile-queue">
          <div className="panel-head">
            <h2 className="panel-label">คิวถัดไป</h2>
            <span className="queue-count">{snapshot.queue.length} เพลง</span>
          </div>
          {snapshot.queue.length === 0 ? (
            <div className="empty-state">ยังไม่มีเพลงในคิว</div>
          ) : (
            <ol className="queue-list">
              {snapshot.queue.map((item, index) => (
                <AdminRow
                  key={item.request_id ?? `${item.media_source}-${index}`}
                  item={item}
                  index={index}
                  queueLength={snapshot.queue.length}
                  busy={!canSend}
                  onCommand={(intent) => send(intent)}
                />
              ))}
            </ol>
          )}
        </section>
      ) : null}

      {token && snapshot ? (
        <SettingsPanel
          settings={snapshot.settings}
          disabled={!canSend}
          onSet={(key, value) => run({ type: 'setting', key, value })}
        />
      ) : null}
      </div>

      {token ? (
        <TabBar<AdminTab>
          tab={tab}
          onTab={setTab}
          tabs={[
            { id: 'play', icon: '🎚', label: 'คุมเพลง' },
            { id: 'queue', icon: '☰', label: 'คิว', count: snapshot?.queue.length },
            { id: 'ask', icon: '🔍', label: 'ขอเพลง' },
            { id: 'more', icon: '⚙', label: 'จอและเสียง' },
          ]}
        />
      ) : null}
    </div>
  )
}
