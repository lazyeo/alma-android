import { describe, expect, it } from 'vitest'
import { nextFoldedMultiline } from './composerMultiline'

const fits = () => true
const overflows = () => false
const unmeasurable = () => undefined

describe('nextFoldedMultiline', () => {
  it('keeps an empty draft on one row, even when its hint wraps', () => {
    expect(
      nextFoldedMultiline({
        multiline: false,
        draft: '',
        wraps: true,
        fitsOneRow: overflows,
      }),
    ).toBe(false)
    expect(
      nextFoldedMultiline({
        multiline: true,
        draft: '',
        wraps: true,
        fitsOneRow: overflows,
      }),
    ).toBe(false)
  })

  it('goes multiline once the draft wraps in the one-row layout', () => {
    expect(
      nextFoldedMultiline({
        multiline: false,
        draft: 'Wraps on a narrow phone.',
        wraps: true,
        fitsOneRow: fits,
      }),
    ).toBe(true)
    expect(
      nextFoldedMultiline({
        multiline: false,
        draft: 'Short',
        wraps: false,
        fitsOneRow: fits,
      }),
    ).toBe(false)
  })

  it('stays multiline when the wider box fits the draft on one line but the one-row capsule would not', () => {
    // The wrapped layout widens the very box it measures: one line there
    // must not undo the wrap, or the layout flips on every frame.
    expect(
      nextFoldedMultiline({
        multiline: true,
        draft: 'Wraps on a narrow phone.',
        wraps: false,
        fitsOneRow: overflows,
      }),
    ).toBe(true)
  })

  it('leaves multiline once the draft fits the one-row capsule again', () => {
    expect(
      nextFoldedMultiline({
        multiline: true,
        draft: 'Short',
        wraps: false,
        fitsOneRow: fits,
      }),
    ).toBe(false)
  })

  it('stays multiline while the draft still wraps or has a line break', () => {
    expect(
      nextFoldedMultiline({
        multiline: true,
        draft: 'long',
        wraps: true,
        fitsOneRow: fits,
      }),
    ).toBe(true)
    expect(
      nextFoldedMultiline({
        multiline: true,
        draft: 'a\nb',
        wraps: false,
        fitsOneRow: fits,
      }),
    ).toBe(true)
  })

  it('stays multiline when the one-row width cannot be measured', () => {
    expect(
      nextFoldedMultiline({
        multiline: true,
        draft: 'Wraps on a narrow phone.',
        wraps: false,
        fitsOneRow: unmeasurable,
      }),
    ).toBe(true)
  })
})
