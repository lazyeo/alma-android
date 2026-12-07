import { describe, expect, it } from 'vitest'
import {
  anchoredMenuHasContent,
  narrowAnchorToContent,
  placeAnchoredMenu,
  placeMenuBesideLift,
} from './anchoredMenuPlacement'

describe('full-width menu triggers', () => {
  const row = (left: number, right: number) => ({
    left,
    right,
    top: 60,
    bottom: 84,
  })

  it('anchors a left-aligned project subtitle to its content', () => {
    // Outer display thread header: subtitle spans 16–396, content 16–150.
    const anchor = narrowAnchorToContent(row(16, 396), [
      row(16, 28),
      row(33, 132),
      row(136, 150),
    ])
    expect(anchor).toEqual(row(16, 150))
    const placement = placeAnchoredMenu(
      anchor,
      { width: 220, height: 200 },
      { width: 412, height: 900 },
    )
    expect(placement.left).toBe(16)
  })

  it('leaves icon buttons and snug triggers on their own box', () => {
    expect(narrowAnchorToContent(row(360, 400), [row(370, 390)])).toEqual(
      row(360, 400),
    )
    expect(narrowAnchorToContent(row(16, 396), [])).toEqual(row(16, 396))
  })
})

describe('anchored menu placement', () => {
  it('aligns the menu right edge to a trigger near the viewport right edge', () => {
    expect(
      placeAnchoredMenu(
        { left: 340, right: 380, top: 40, bottom: 80 },
        { width: 200, height: 180 },
        { width: 400, height: 800 },
      ),
    ).toMatchObject({
      left: 180,
      top: 84,
      placement: 'below',
      originX: 'right',
    })
  })

  it('flips above when there is not enough room below', () => {
    expect(
      placeAnchoredMenu(
        { left: 210, right: 250, top: 700, bottom: 740 },
        { width: 190, height: 220 },
        { width: 400, height: 800 },
      ),
    ).toMatchObject({ top: 476, placement: 'above' })
  })

  it('clamps press-point menus to safe viewport bounds', () => {
    expect(
      placeAnchoredMenu(
        { left: 2, right: 2, top: 2, bottom: 2 },
        { width: 180, height: 120 },
        { width: 400, height: 800 },
        { top: 20, right: 8, bottom: 24, left: 12 },
      ),
    ).toMatchObject({ left: 12, top: 20 })
  })
})

describe('menus beside a lifted row or preview card', () => {
  // Unfolded inner display in split layout: the list pane on the left, the
  // thread pane from x 360, the preview card in the thread column.
  const viewport = { width: 880, height: 760 }
  const menu = { width: 296, height: 420 }

  it('opens below the card when it fits there, keeping the press x', () => {
    const card = { left: 380, right: 860, top: 60, bottom: 260 }
    expect(
      placeMenuBesideLift(
        { left: 420, right: 420, top: 400, bottom: 400 },
        card,
        menu,
        viewport,
      ),
    ).toEqual({ left: 420, top: 270, placement: 'below', originX: 'left' })
  })

  it('moves beside the card when neither above nor below has room', () => {
    // A 280px card in the middle leaves 214px above and 254px below.
    const card = { left: 380, right: 860, top: 220, bottom: 500 }
    const placement = placeMenuBesideLift(
      { left: 520, right: 520, top: 300, bottom: 300 },
      card,
      menu,
      viewport,
    )
    // Left of the card (the right side has no room), its top beside the card's.
    expect(placement).toEqual({
      left: 380 - 6 - 4 - 296,
      top: 214,
      placement: 'below',
      originX: 'right',
    })
    expect(placement.left + menu.width).toBeLessThanOrEqual(card.left)
  })

  it('prefers the side nearer the press when both have room', () => {
    const card = { left: 320, right: 560, top: 220, bottom: 500 }
    expect(
      placeMenuBesideLift(
        { left: 500, right: 500, top: 300, bottom: 300 },
        card,
        menu,
        viewport,
      ),
    ).toMatchObject({ left: 570, originX: 'left' })
    expect(
      placeMenuBesideLift(
        { left: 340, right: 340, top: 300, bottom: 300 },
        card,
        menu,
        viewport,
      ),
    ).toMatchObject({ left: 14, originX: 'right' })
  })

  it('keeps the menu on screen beside a card near the bottom', () => {
    const card = { left: 380, right: 860, top: 420, bottom: 700 }
    expect(
      placeMenuBesideLift(
        { left: 520, right: 520, top: 600, bottom: 600 },
        card,
        menu,
        viewport,
      ),
    ).toMatchObject({ top: 760 - 8 - 420 })
  })

  it('falls back to the vertical spot when no side has room either', () => {
    const card = { left: 8, right: 872, top: 220, bottom: 500 }
    const anchor = { left: 520, right: 520, top: 300, bottom: 300 }
    expect(placeMenuBesideLift(anchor, card, menu, viewport)).toEqual(
      placeAnchoredMenu(
        { left: 520, right: 520, top: 214, bottom: 506 },
        menu,
        viewport,
      ),
    )
  })
})

describe('anchored menu content', () => {
  it('stays closed when it has neither rows nor a header', () => {
    expect(anchoredMenuHasContent(0, false)).toBe(false)
    expect(anchoredMenuHasContent(0, true)).toBe(true)
    expect(anchoredMenuHasContent(1, false)).toBe(true)
  })
})
