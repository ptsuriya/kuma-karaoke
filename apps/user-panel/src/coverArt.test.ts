import { describe, expect, it } from 'vitest'
import { coverArt, firstGraphemeCluster, fnv1a } from './coverArt'

describe('coverArt', () => {
  it('is deterministic for the same input', () => {
    const a = coverArt('folder/song-1', 'รักเธอ', 'Cm')
    const b = coverArt('folder/song-1', 'รักเธอ', 'Cm')
    expect(a).toBe(b)
  })

  it('changes when songId changes', () => {
    const a = coverArt('folder/song-1', 'รักเธอ', 'Cm')
    const b = coverArt('folder/song-2', 'รักเธอ', 'Cm')
    expect(a).not.toBe(b)
  })

  it('returns an SVG data URI', () => {
    const value = coverArt('abc', 'Hello', 'C')
    expect(value.startsWith('data:image/svg+xml;charset=UTF-8,')).toBe(true)
    const decoded = decodeURIComponent(value.replace('data:image/svg+xml;charset=UTF-8,', ''))
    expect(decoded).toContain('<svg')
    expect(decoded).toContain('MIDI')
  })

  it('matches snapshot for a stable Thai title/key', () => {
    expect(coverArt('demo-123', 'กอด', 'Am')).toMatchSnapshot()
  })
})

describe('firstGraphemeCluster', () => {
  it('keeps Thai base + vowel + tone mark together', () => {
    // "ที่รัก" => first cluster is ท + ี + ่ (base + vowel + tone)
    expect(firstGraphemeCluster('ที่รัก')).toBe('ที่')
  })

  it('keeps Thai consonant + tone mark together', () => {
    // "กี้" => ก + ี + ้
    expect(firstGraphemeCluster('กี้บอย')).toBe('กี้')
  })

  it('handles plain ASCII', () => {
    expect(firstGraphemeCluster('Hello')).toBe('H')
  })

  it('handles empty/whitespace', () => {
    expect(firstGraphemeCluster('   ')).toBe('?')
    expect(firstGraphemeCluster('')).toBe('?')
  })
})

describe('fnv1a', () => {
  it('is deterministic', () => {
    expect(fnv1a('song-1')).toBe(fnv1a('song-1'))
  })
})
