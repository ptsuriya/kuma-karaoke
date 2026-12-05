import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

function mockFetch(snapshot: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => snapshot,
  })
}

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '#/j/ROOM1'
    vi.restoreAllMocks()
  })

  it('renders now playing and queue from snapshot', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch({
        queue_version: 1,
        now_playing: {
          request_id: 'np1',
          title: 'ที่รัก',
          artist: 'ศิลปิน ก',
          media_source: 'midi',
          song_key: 'Cm',
          singer_name: 'โบว์',
        },
        queue: [
          {
            request_id: 'q1',
            title: 'เพลงยูทูบ',
            media_source: 'youtube',
            video_id: 'dQw4w9WgXcQ',
            singer_name: 'นัท',
          },
        ],
      }),
    )

    render(<App />)

    expect(await screen.findByText('คิวเพลง')).toBeInTheDocument()
    expect(await screen.findByText('ที่รัก')).toBeInTheDocument()
    expect(screen.getByText('เพลงยูทูบ')).toBeInTheDocument()
    expect(screen.getByText('รหัสห้อง: ROOM1')).toBeInTheDocument()
    expect(screen.getByText('กำลังเล่น')).toBeInTheDocument()
  })

  it('shows missing-code message for invalid route', async () => {
    window.location.hash = '#/bad'
    vi.stubGlobal('fetch', vi.fn())
    render(<App />)
    expect(await screen.findByText('ไม่พบรหัสห้อง กรุณาสแกน QR Code อีกครั้ง')).toBeInTheDocument()
  })
})
