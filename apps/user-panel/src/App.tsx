import { useYouTubeTitle, youtubeTitle } from './youtubeTitle'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  cancelMyRequest,
  controlMySong,
  fetchLibrary,
  searchYoutube,
  submitRequest,
  type LibraryItem,
  type YoutubeResult,
} from './api'
import { coverArt, youtubeThumbnail } from './coverArt'
import { createIdempotencyKey } from './idempotency'
import {
  clearPendingAttempt,
  loadPendingAttempt,
  rememberSubmittedKey,
  savePendingAttempt,
  type PendingAttempt,
} from './requestStore'
import { AvatarBadge, MicChooser, ProfileForm, SingerTag } from './AvatarViews'
import type { Avatar } from './avatars'
import {
  initialOther,
  loadOtherSinger,
  loadProfile,
  saveOtherSinger,
  saveProfile,
  singerFor,
  type MicChoice,
  type Profile,
} from './profile'
import { AdminApp, parseAdminHash, type AdminRoute } from './admin'
import { currentJoinCode } from './route'
import type { MyRequest, MyRequests, QueueItem, SongControl } from './types'
import { useMyRequests } from './useRequests'
import { useSnapshot } from './useSnapshot'
import { youtubeId } from './youtube'

function itemKey(item: QueueItem, index: number): string {
  return item.request_id ?? `${item.media_source}-${item.video_id ?? item.title}-${index}`
}

function CoverArt({ item }: { item: QueueItem }) {
  const [useFallback, setUseFallback] = useState(false)
  const label = `${item.title}${item.artist ? ` - ${item.artist}` : ''}`
  const fallback = coverArt(
    item.request_id ?? item.video_id ?? item.title,
    item.title,
    item.song_key ?? '',
  )

  if (item.media_source === 'youtube' && item.video_id && !useFallback) {
    return (
      <img
        className="cover-art"
        src={youtubeThumbnail(item.video_id)}
        alt={label}
        loading="lazy"
        onError={() => setUseFallback(true)}
      />
    )
  }

  return <img className="cover-art" src={fallback} alt={label} loading="lazy" />
}

/** The key change the singer asked for, e.g. "+2"; nothing at the song's own key. */
function pitchLabel(item: QueueItem): string | null {
  const pitch = item.pitch_adj ?? 0
  if (!pitch) return null
  return pitch > 0 ? `+${pitch}` : `${pitch}`
}

function QueueRow({ item, index }: { item: QueueItem; index: number }) {
  return (
    <li className="queue-row">
      <div className="queue-index">{index + 1}</div>
      <CoverArt item={item} />
      <div className="queue-meta">
        <div className="queue-title" translate="no">{item.title}</div>
        {item.artist ? <div className="queue-artist">{item.artist}</div> : null}
        <div className="queue-tags">
          <span className={`tag tag-${item.media_source}`}>
            {item.media_source === 'youtube' ? 'YouTube' : 'MIDI'}
          </span>
          {pitchLabel(item) ? <span className="tag">คีย์ {pitchLabel(item)}</span> : null}
          {item.singer_name ? <SingerTag name={item.singer_name} avatar={item.avatar} /> : null}
        </div>
      </div>
    </li>
  )
}

function NowPlaying({ item }: { item: QueueItem | null }) {
  if (!item) {
    return (
      <section className="panel now-playing">
        <h2 className="panel-label">กำลังเล่น</h2>
        <div className="empty-state">ยังไม่มีเพลงที่กำลังเล่น</div>
      </section>
    )
  }

  return (
    <section className="panel now-playing">
      <h2 className="panel-label">กำลังเล่น</h2>
      <div className="now-playing-card">
        <CoverArt item={item} />
        <div className="queue-meta">
          <div className="queue-title now-title">{item.title}</div>
          {item.artist ? <div className="queue-artist">{item.artist}</div> : null}
          <div className="queue-tags">
            <span className={`tag tag-${item.media_source}`}>
              {item.media_source === 'youtube' ? 'YouTube' : 'MIDI'}
            </span>
            {pitchLabel(item) ? <span className="tag">คีย์ {pitchLabel(item)}</span> : null}
            {item.singer_name ? <SingerTag name={item.singer_name} avatar={item.avatar} /> : null}
          </div>
        </div>
      </div>
    </section>
  )
}

type Picked =
  | { kind: 'midi'; song: LibraryItem }
  | { kind: 'youtube'; videoId: string; url: string; title?: string }

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    Pending: 'รอโฮสต์รับ',
    Accepted: 'รับแล้ว',
    Queued: 'อยู่ในคิว',
    Preparing: 'กำลังเตรียม',
    Ready: 'พร้อม',
    Playing: 'กำลังเล่น',
    Completed: 'เล่นจบแล้ว',
    Cancelled: 'ยกเลิก',
    Failed: 'เปิดเพลงไม่ได้',
  }
  return map[status] ?? status
}

/** A request the guest may still take back: the host has not started it. */
const CANCELLABLE = new Set(['Pending', 'Accepted', 'Queued'])

function RequestRow({
  req,
  position,
  playing,
  busy,
  guideOff,
  paused,
  onCancel,
  onControl,
}: {
  req: MyRequest
  /** 1-based place in the host's queue, when the song is in it. */
  position: number | null
  playing: boolean
  busy: boolean
  guideOff: boolean
  paused: boolean
  onCancel: () => void
  onControl: (action: SongControl) => void
}) {
  const status = playing ? 'Playing' : req.status
  return (
    <li className="my-request-row">
      <div className="my-request-main">
        <div className="queue-title" translate="no">{req.title}</div>
        {req.artist ? <div className="queue-artist">{req.artist}</div> : null}
        {req.singer_name ? (
          <div className="queue-tags">
            <SingerTag name={req.singer_name} avatar={req.avatar} />
          </div>
        ) : null}
        {!playing && position ? (
          <div className="queue-position" aria-live="polite">
            {position === 1 ? 'เพลงถัดไปเป็นของคุณ เตรียมตัวได้เลย' : `คิวที่ ${position} (อีก ${position - 1} เพลง)`}
          </div>
        ) : null}
        {playing ? (
          <div className="admin-actions" aria-label="ควบคุมเพลงของฉัน">
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => onControl(paused ? 'resume' : 'pause')}>
              {paused ? 'เล่นต่อ' : 'พัก'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => onControl(guideOff ? 'guide_on' : 'guide_off')}
            >
              {guideOff ? 'เปิดทำนองนำ' : 'ปิดทำนองนำ'}
            </button>
            <button
              type="button"
              className="btn-secondary btn-danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm('จบเพลงของคุณตอนนี้เลย?')) onControl('end')
              }}
            >
              จบเพลง
            </button>
          </div>
        ) : null}
      </div>
      <span className={`status-pill status-${status.toLowerCase()}`}>{statusLabel(status)}</span>
      {req.status === 'Failed' ? <span className="status-hint">ลองขอเพลงอื่น หรือขอเวอร์ชันอื่นของเพลงนี้</span> : null}
      {!playing && CANCELLABLE.has(req.status) ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`ยกเลิก "${req.title}"?`)) onCancel()
          }}
        >
          ยกเลิก
        </button>
      ) : null}
    </li>
  )
}

function pickedLabel(picked: Picked): string {
  if (picked.kind === 'midi') return picked.song.artist ? `${picked.song.title} - ${picked.song.artist}` : picked.song.title
  return picked.title || `YouTube ${picked.videoId}`
}

export function RequestSection({
  code,
  guestId,
  onSubmitted,
  profile = null,
}: {
  code: string
  guestId: string
  onSubmitted: () => Promise<void>
  /** The guest's own profile; none on the admin tablet, so no "ฉันเอง". */
  profile?: Profile | null
}) {
  const [choice, setChoice] = useState<MicChoice>(profile ? 'self' : 'other')
  const [other, setOther] = useState<{ name: string; avatar: Avatar }>(() => initialOther(loadOtherSinger(), profile))
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<LibraryItem[]>([])
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [pitchAdj, setPitchAdj] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingAttempt, setPendingAttempt] = useState<PendingAttempt | null>(() => loadPendingAttempt())
  const debounceRef = useRef<number | null>(null)

  useEffect(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    const trimmed = query.trim()
    if (!trimmed) {
      setResults([])
      setSearching(false)
      return
    }
    const yt = youtubeId(trimmed)
    if (yt) {
      // Direct YouTube link: no library search.
      setResults([])
      setSearching(false)
      return
    }
    setSearching(true)
    debounceRef.current = window.setTimeout(() => {
      const controller = new AbortController()
      void fetchLibrary(code, trimmed, controller.signal)
        .then((items) => {
          setResults(items)
        })
        .catch((err) => {
          if ((err as { name?: string }).name === 'AbortError') return
          setResults([])
        })
        .finally(() => {
          setSearching(false)
        })
    }, 300)
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
    }
  }, [code, query])

  const youtubeFromQuery = useMemo(() => youtubeId(query), [query])
  const linkTitle = useYouTubeTitle(youtubeFromQuery)
  const [ytResults, setYtResults] = useState<YoutubeResult[] | null>(null)
  const [ytBusy, setYtBusy] = useState(false)
  const [ytError, setYtError] = useState<string | null>(null)

  // Clips from imported karaoke channels show up while typing; free.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 || youtubeId(q)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void searchYoutube(code, q, 'directory', controller.signal)
        .then((items) => {
          if (items.length > 0 && !controller.signal.aborted) setYtResults(items)
        })
        .catch(() => undefined)
    }, 350)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [code, query])

  async function onSearchYoutube() {
    const q = query.trim()
    if (q.length < 2 || ytBusy) return
    setYtBusy(true)
    setYtError(null)
    try {
      setYtResults(await searchYoutube(code, q, 'live'))
    } catch (err) {
      setYtResults(null)
      setYtError(
        err instanceof ApiError && err.serverMessage
          ? err.serverMessage
          : err instanceof ApiError && err.status === 429
            ? 'ค้นบ่อยเกินไป รอสักครู่แล้วลองใหม่'
            : 'ค้น YouTube ไม่สำเร็จ ลองวางลิงก์แทน',
      )
    } finally {
      setYtBusy(false)
    }
  }

  function pickMidi(song: LibraryItem) {
    setPicked({ kind: 'midi', song })
    setNotice(null)
    setError(null)
  }

  function pickYoutube(videoId: string, title?: string) {
    setPicked({ kind: 'youtube', videoId, url: query.trim(), title })
    setPitchAdj(0)
    setNotice(null)
    setError(null)
  }

  async function pickLink(videoId: string) {
    pickYoutube(videoId, linkTitle ?? undefined)
    if (linkTitle) return
    // Picked before YouTube answered: fill the name in when it does.
    const title = await youtubeTitle(videoId)
    if (title) setPicked((now) => (now?.kind === 'youtube' && now.videoId === videoId && !now.title ? { ...now, title } : now))
  }

  async function doSubmit(attempt: PendingAttempt) {
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      await submitRequest({
        code,
        idempotencyKey: attempt.idempotencyKey,
        guestId,
        singerName: attempt.singerName,
        avatar: attempt.avatar,
        mediaSource: attempt.mediaSource,
        songId: attempt.songId,
        title: attempt.title,
        artist: attempt.artist,
        videoId: attempt.videoId,
        pitchAdj: attempt.pitchAdj,
      })
      rememberSubmittedKey(attempt.idempotencyKey)
      clearPendingAttempt()
      setPendingAttempt(null)
      setPicked(null)
      setQuery('')
      setResults([])
      // The clip list belonged to the old search: clear it with the box.
      setYtResults(null)
      setYtError(null)
      setPitchAdj(0)
      setNotice('ขอเพลงแล้ว')
      await onSubmitted()
    } catch (err) {
      if (err instanceof ApiError && err.status === 429 && err.serverMessage) {
        // Over this guest's request limit: retrying will not help yet.
        clearPendingAttempt()
        setPendingAttempt(null)
        setError(err.serverMessage)
        return
      }
      // Keep pending attempt so a retry reuses the same idempotency key.
      setError('ส่งไม่สำเร็จ กดลองใหม่ได้ (จะไม่ส่งซ้ำ)')
    } finally {
      setSubmitting(false)
    }
  }

  async function onSubmit() {
    if (submitting) return
    const singer = singerFor(choice, profile, other)
    if (!singer) {
      setError('ใส่ชื่อคนร้องก่อนนะ')
      return
    }
    if (!picked) {
      setError('กรุณาเลือกเพลงหรือวางลิงก์ YouTube')
      return
    }
    const attempt: PendingAttempt = {
      idempotencyKey: createIdempotencyKey(),
      singerName: singer.singerName,
      avatar: singer.avatar,
      mediaSource: picked.kind,
      songId: picked.kind === 'midi' ? picked.song.song_id : picked.videoId,
      title: picked.kind === 'midi' ? picked.song.title : picked.title || `YouTube ${picked.videoId}`,
      artist: picked.kind === 'midi' ? picked.song.artist : undefined,
      videoId: picked.kind === 'youtube' ? picked.videoId : undefined,
      pitchAdj: picked.kind === 'midi' ? pitchAdj : 0,
    }
    if (choice === 'other') saveOtherSinger({ name: singer.singerName, avatar: singer.avatar })
    savePendingAttempt(attempt)
    setPendingAttempt(attempt)
    await doSubmit(attempt)
  }

  async function onRetry() {
    if (!pendingAttempt || submitting) return
    await doSubmit(pendingAttempt)
  }

  const canSubmit = !submitting && !!picked && singerFor(choice, profile, other) !== null

  return (
    <section className="panel">
      <h2 className="panel-label">ขอเพลง</h2>

      <label className="field">
        <span className="field-label">ค้นหาเพลง หรือวางลิงก์ YouTube</span>
        <div className="search-box">
        <input
          className="input"
          value={picked ? pickedLabel(picked) : query}
          readOnly={!!picked}
          onChange={(e) => {
            setQuery(e.target.value)
            setPicked(null)
            setYtResults(null)
            setYtError(null)
            setError(null)
            setNotice(null)
          }}
          placeholder="พิมพ์ชื่อเพลง/ศิลปิน หรือวางลิงก์…"
          type="search"
          enterKeyHint="search"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          autoComplete="off"
        />
        {query || picked ? (
          <button
            type="button"
            className="search-clear"
            aria-label="ล้างการค้นหา"
            onClick={() => {
              setQuery('')
              setPicked(null)
              setResults([])
              setYtResults(null)
              setYtError(null)
              setError(null)
            }}
          >
            ×
          </button>
        ) : null}
        </div>
      </label>

      {youtubeFromQuery && !picked ? (
        <div className="pick-box">
          <div className="pick-info">
            <span className="tag tag-youtube">YouTube</span>
            <span className="pick-title">{linkTitle ?? `วิดีโอ: ${youtubeFromQuery}`}</span>
          </div>
          <button type="button" className="btn-secondary" onClick={() => void pickLink(youtubeFromQuery)}>
            ใช้ลิงก์นี้
          </button>
        </div>
      ) : null}

      {!youtubeFromQuery && !picked && query.trim() && results.length > 0 ? (
        <ul className="search-results">
          {results.map((song) => (
            <li key={song.song_id}>
              <button type="button" className="search-result" onClick={() => pickMidi(song)}>
                <span className="queue-title">{song.title}</span>
                {song.artist ? <span className="queue-artist"> {song.artist}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {!youtubeFromQuery && !picked && searching ? <div className="muted">กำลังค้นหา…</div> : null}
      {!youtubeFromQuery && !picked && !searching && query.trim().length >= 2 && results.length === 0 && !ytResults ? (
        <div className="muted">ไม่พบ “{query.trim()}” ในเพลง MIDI ลองค้นใน YouTube ด้านล่าง</div>
      ) : null}

      {!youtubeFromQuery && query.trim().length >= 2 && !picked ? (
        <button type="button" className="btn-secondary yt-search-btn" disabled={ytBusy} onClick={() => void onSearchYoutube()}>
          {ytBusy ? 'กำลังค้น YouTube…' : `ค้น "${query.trim()}" ทั่ว YouTube`}
        </button>
      ) : null}
      {ytError ? <div className="form-error" role="alert">{ytError}</div> : null}
      {ytResults && !picked ? (
        ytResults.length === 0 ? (
          <div className="muted">ไม่เจอคลิปใน YouTube</div>
        ) : (
          <>
          <div className="field-label">คลิป YouTube</div>
          <ul className="search-results">
            {ytResults.map((clip) => (
              <li key={clip.video_id}>
                <button type="button" className="search-result yt-result" onClick={() => pickYoutube(clip.video_id, clip.title)}>
                  {clip.thumbnail_url ? <img src={clip.thumbnail_url} alt="" loading="lazy" /> : null}
                  <span>
                    <span className="queue-title">{clip.title}</span>
                    {clip.channel_title ? <span className="queue-artist"> {clip.channel_title}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          </>
        )
      ) : null}

      {picked ? (
        <div className="picked-box">
          <div className="picked-head">
            <span className="field-label">เพลงที่เลือก</span>
            <span className={`tag tag-${picked.kind === 'youtube' ? 'youtube' : 'midi'}`}>
              {picked.kind === 'youtube' ? 'YouTube' : 'MIDI'}
            </span>
          </div>
          <div className="pick-title">
            {picked.kind === 'midi' ? picked.song.title : picked.title || `YouTube ${picked.videoId}`}
          </div>
          {picked.kind === 'midi' && picked.song.artist ? (
            <div className="queue-artist">{picked.song.artist}</div>
          ) : null}

          {picked.kind === 'midi' ? (
            <div className="field pitch-field" role="group" aria-labelledby="pitch-label">
              <span className="field-label" id="pitch-label">คีย์ · ปรับเสียงสูง-ต่ำ</span>
              <div className="pitch-control">
                <button
                  type="button"
                  className="btn-step"
                  aria-label="ลดคีย์"
                  onClick={() => setPitchAdj((v) => Math.max(-6, v - 1))}
                  disabled={pitchAdj <= -6}
                >
                  -
                </button>
                <span className="pitch-value" aria-live="polite">
                  {pitchAdj > 0 ? `+${pitchAdj}` : pitchAdj}
                </span>
                <button
                  type="button"
                  className="btn-step"
                  aria-label="เพิ่มคีย์"
                  onClick={() => setPitchAdj((v) => Math.min(6, v + 1))}
                  disabled={pitchAdj >= 6}
                >
                  +
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <MicChooser
        songTitle={picked ? (picked.kind === 'midi' ? picked.song.title : picked.title || `YouTube ${picked.videoId}`) : null}
        choice={choice}
        onChoice={(next) => {
          setChoice(next)
          setError(null)
        }}
        profile={profile}
        other={other}
        onOther={(next) => {
          setOther(next)
          setError(null)
        }}
      />

      {error ? <div className="form-error" role="alert">{error}</div> : null}
      {notice ? <div className="form-notice" role="status">{notice}</div> : null}

      <div className="actions">
        {/* Enabled while idle, so a missing name or song gets its message instead of a dead button. */}
        <button type="button" className="btn-primary" onClick={() => void onSubmit()} disabled={submitting} aria-disabled={!canSubmit}>
          {submitting ? 'กำลังขอเพลง…' : 'ขอเพลงนี้'}
        </button>
        {pendingAttempt && !submitting ? (
          <button type="button" className="btn-secondary" onClick={() => void onRetry()}>
            ลองส่งอีกครั้ง
          </button>
        ) : null}
      </div>
    </section>
  )
}

/** A short buzz when one of this phone's songs becomes next. */
function useNextBuzz(isNext: boolean) {
  const was = useRef(isNext)
  useEffect(() => {
    if (isNext && !was.current) navigator.vibrate?.(80)
    was.current = isNext
  }, [isNext])
}

function positionOf(queue: QueueItem[], requestId: string): number | null {
  const index = queue.findIndex((item) => item.request_id === requestId)
  return index < 0 ? null : index + 1
}

function MyRequestsPanel({
  code,
  guestId,
  mine,
  queue,
  refresh,
}: {
  code: string
  guestId: string
  mine: MyRequests | null
  queue: QueueItem[]
  refresh: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  // What this phone last asked for, so the buttons show the opposite action.
  const [paused, setPaused] = useState(false)
  const [guideOff, setGuideOff] = useState(false)
  const playingId = mine?.nowPlayingRequestId ?? null
  const ownPlaying = !!mine && mine.requests.some((req) => req.id === playingId)
  useEffect(() => {
    setPaused(false)
    setGuideOff(false)
  }, [playingId])

  async function act(run: () => Promise<void>, done: string) {
    setBusy(true)
    setMessage(null)
    try {
      await run()
      setMessage(done)
      await refresh()
    } catch (err) {
      setMessage(err instanceof ApiError && err.serverMessage ? err.serverMessage : 'ทำไม่สำเร็จ ลองใหม่อีกครั้ง')
    } finally {
      setBusy(false)
    }
  }

  const requests = mine?.requests ?? []
  useNextBuzz(requests.some((req) => positionOf(queue, req.id) === 1))
  const left = mine ? Math.max(0, mine.limit - mine.waiting) : null
  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-label">เพลงของฉัน</h2>
        {left !== null ? (
          <span className="queue-count">{left > 0 ? `ขอได้อีก ${left} เพลง` : 'รอเพลงของคุณก่อน'}</span>
        ) : null}
      </div>
      {message ? <div className="form-notice" role="status">{message}</div> : null}
      {requests.length === 0 ? (
        <div className="empty-state">ยังไม่มีคำขอจากเครื่องนี้</div>
      ) : (
        <ul className="my-requests">
          {requests.map((req) => (
            <RequestRow
              key={req.id}
              req={req}
              position={positionOf(queue, req.id)}
              playing={ownPlaying && req.id === playingId}
              busy={busy}
              paused={paused}
              guideOff={guideOff}
              onCancel={() => void act(() => cancelMyRequest(code, req.id, guestId), 'ยกเลิกแล้ว')}
              onControl={(action) =>
                void act(async () => {
                  await controlMySong(code, req.id, guestId, action)
                  if (action === 'pause' || action === 'resume') setPaused(action === 'pause')
                  if (action === 'guide_off' || action === 'guide_on') setGuideOff(action === 'guide_off')
                }, 'ส่งคำสั่งแล้ว')
              }
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/** No room code in the link: let the guest type the code shown on the TV. */
function JoinCodeForm() {
  const [value, setValue] = useState('')
  const trimmed = value.trim().toUpperCase()

  return (
    <section className="panel">
      <h2 className="panel-label">เข้าห้อง</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (trimmed) window.location.hash = `#/j/${encodeURIComponent(trimmed)}`
        }}
      >
        <label className="field">
          <span className="field-label">สแกน QR Code บนจอ หรือพิมพ์รหัสห้อง</span>
          <input
            className="input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="เช่น N9H2LT"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
          />
        </label>
        <button type="submit" className="btn-primary" disabled={!trimmed}>
          เข้าห้อง
        </button>
      </form>
    </section>
  )
}

function App() {
  const [code, setCode] = useState<string | null>(() => currentJoinCode())
  const [admin, setAdmin] = useState<AdminRoute | null>(() => parseAdminHash(window.location.hash))

  useEffect(() => {
    const onHashChange = () => {
      setCode(currentJoinCode())
      setAdmin(parseAdminHash(window.location.hash))
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const [profile, setProfile] = useState<Profile | null>(() => loadProfile())
  const [editingProfile, setEditingProfile] = useState(false)
  const { snapshot, offline, loading, error } = useSnapshot(admin ? null : code)
  const { mine, guestId, refresh } = useMyRequests(admin ? null : code)

  if (admin) {
    return <AdminApp code={admin.code} token={admin.token} />
  }

  return (
    <div className="app">
      <header className="app-header">
        <p className="brand">KUMA Karaoke</p>
        <h1>ขอเพลง</h1>
        {code ? <p className="session-code" translate="no">รหัสห้อง: {code}</p> : null}
        {code && profile && !editingProfile ? (
          <button
            type="button"
            className="profile-chip"
            aria-label={`แก้โปรไฟล์ ${profile.name}`}
            onClick={() => setEditingProfile(true)}
          >
            <AvatarBadge avatar={profile.avatar} name={profile.name} size={32} />
            <span className="profile-chip-name" translate="no">{profile.name}</span>
            <span className="profile-chip-edit" aria-hidden="true">แก้</span>
          </button>
        ) : null}
      </header>

      {offline ? <div className="offline-banner" role="status">ออฟไลน์ - กำลังเชื่อมต่อใหม่…</div> : null}

      {!code ? <JoinCodeForm /> : null}

      {code && (!profile || editingProfile) ? (
        <ProfileForm
          initial={profile}
          onSave={(next) => {
            saveProfile(next)
            setProfile(next)
            setEditingProfile(false)
          }}
          onCancel={profile ? () => setEditingProfile(false) : undefined}
        />
      ) : null}
      {/* Stays mounted while the profile is edited, so a picked song is kept. */}
      {code && profile ? (
        <RequestSection code={code} guestId={guestId} onSubmitted={refresh} profile={profile} />
      ) : null}
      {code ? <MyRequestsPanel code={code} guestId={guestId} mine={mine} queue={snapshot?.queue ?? []} refresh={refresh} /> : null}

      {code && loading && !snapshot ? (
        <section className="panel">
          <div className="empty-state">กำลังโหลดคิวเพลง…</div>
        </section>
      ) : null}

      {code && error && !snapshot && !loading ? (
        <section className="panel">
          <div className="empty-state">เชื่อมต่อไม่ได้ กรุณาลองใหม่อีกครั้ง</div>
        </section>
      ) : null}

      {snapshot ? (
        <>
          <NowPlaying item={snapshot.now_playing} />
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-label">คิวถัดไป</h2>
              <span className="queue-count">{snapshot.queue.length} เพลง</span>
            </div>
            {snapshot.queue.length === 0 ? (
              <div className="empty-state">ยังไม่มีเพลงในคิว</div>
            ) : (
              <ol className="queue-list">
                {snapshot.queue.map((item, index) => (
                  <QueueRow key={itemKey(item, index)} item={item} index={index} />
                ))}
              </ol>
            )}
          </section>
        </>
      ) : null}

      <footer className="app-footer">
        <span>คิวอัปเดตเองทุกไม่กี่วินาที</span>
      </footer>
    </div>
  )
}

export default App
