import { useEffect, useState } from 'react'
import { coverArt, youtubeThumbnail } from './coverArt'
import { currentJoinCode } from './route'
import type { QueueItem } from './types'
import { useSnapshot } from './useSnapshot'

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

function QueueRow({ item, index }: { item: QueueItem; index: number }) {
  return (
    <li className="queue-row">
      <div className="queue-index">{index + 1}</div>
      <CoverArt item={item} />
      <div className="queue-meta">
        <div className="queue-title">{item.title}</div>
        {item.artist ? <div className="queue-artist">{item.artist}</div> : null}
        <div className="queue-tags">
          <span className={`tag tag-${item.media_source}`}>
            {item.media_source === 'youtube' ? 'YouTube' : 'MIDI'}
          </span>
          {item.song_key ? <span className="tag">คีย์ {item.song_key}</span> : null}
          {item.singer_name ? <span className="tag tag-singer">ร้องโดย {item.singer_name}</span> : null}
        </div>
      </div>
    </li>
  )
}

function NowPlaying({ item }: { item: QueueItem | null }) {
  if (!item) {
    return (
      <section className="panel now-playing">
        <p className="panel-label">กำลังเล่น</p>
        <div className="empty-state">ยังไม่มีเพลงที่กำลังเล่น</div>
      </section>
    )
  }

  return (
    <section className="panel now-playing">
      <p className="panel-label">กำลังเล่น</p>
      <div className="now-playing-card">
        <CoverArt item={item} />
        <div className="queue-meta">
          <div className="queue-title now-title">{item.title}</div>
          {item.artist ? <div className="queue-artist">{item.artist}</div> : null}
          <div className="queue-tags">
            <span className={`tag tag-${item.media_source}`}>
              {item.media_source === 'youtube' ? 'YouTube' : 'MIDI'}
            </span>
            {item.song_key ? <span className="tag">คีย์ {item.song_key}</span> : null}
            {item.singer_name ? <span className="tag tag-singer">ร้องโดย {item.singer_name}</span> : null}
          </div>
        </div>
      </div>
    </section>
  )
}

function App() {
  const [code, setCode] = useState<string | null>(() => currentJoinCode())

  useEffect(() => {
    const onHashChange = () => setCode(currentJoinCode())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const { snapshot, offline, loading, error } = useSnapshot(code)

  return (
    <div className="app">
      <header className="app-header">
        <p className="brand">KUMA Karaoke</p>
        <h1>คิวเพลง</h1>
        {code ? <p className="session-code">รหัสห้อง: {code}</p> : null}
      </header>

      {offline ? <div className="offline-banner" role="status">ออฟไลน์ - กำลังเชื่อมต่อใหม่...</div> : null}

      {!code ? (
        <section className="panel">
          <div className="empty-state">ไม่พบรหัสห้อง กรุณาสแกน QR Code อีกครั้ง</div>
        </section>
      ) : null}

      {code && loading && !snapshot ? (
        <section className="panel">
          <div className="empty-state">กำลังโหลดคิวเพลง...</div>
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
              <p className="panel-label">คิวถัดไป</p>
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
        <span>อัปเดตอัตโนมัติทุก 3 วินาที</span>
      </footer>
    </div>
  )
}

export default App
