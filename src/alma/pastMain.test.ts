import { describe, expect, it } from 'vitest'
import { formatPastMainUntil, parsePastMain } from './pastMain'

describe('parsePastMain', () => {
  it('keeps the desktop order and fields', () => {
    expect(
      parsePastMain({
        threads: [
          { threadId: 'b', until: '2026-11-20T08:00:00.000Z', title: 'B' },
          { threadId: 'a', until: '2026-11-01T08:00:00.000Z', title: ' A ' },
        ],
      }),
    ).toEqual([
      { threadId: 'b', until: '2026-11-20T08:00:00.000Z', title: 'B' },
      { threadId: 'a', until: '2026-11-01T08:00:00.000Z', title: 'A' },
    ])
  })

  it('skips entries without a thread id and repeated ids', () => {
    expect(
      parsePastMain({
        threads: [
          null,
          'x',
          { threadId: '' },
          { threadId: 7, title: 'number' },
          { title: 'no id' },
          { threadId: 'ok', until: 12, title: null },
          { threadId: 'ok', until: '2026-11-01T00:00:00Z', title: 'again' },
        ],
      }),
    ).toEqual([{ threadId: 'ok', until: '', title: '' }])
  })

  it('reads a malformed body as an empty list', () => {
    expect(parsePastMain(undefined)).toEqual([])
    expect(parsePastMain({ threads: 'nope' })).toEqual([])
    expect(parsePastMain([])).toEqual([])
  })
})

describe('formatPastMainUntil', () => {
  it('formats a valid date and drops anything else', () => {
    // Local noon, so the day is the same in every test time zone.
    const noon = new Date(2026, 10, 20, 12).toISOString()
    expect(formatPastMainUntil(noon, 'en-US')).toBe('Nov 20, 2026')
    expect(formatPastMainUntil('', 'en-US')).toBeUndefined()
    expect(formatPastMainUntil('not a date', 'en-US')).toBeUndefined()
  })
})
