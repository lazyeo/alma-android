import { describe, expect, it } from 'vitest'
import {
  anchoredMenuHasContent,
  narrowAnchorToContent,
  paneInsets,
  placeAnchoredMenu,
  placeMenuBesideLift,
  withSafeArea,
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

  // The thread pane, x 360 to 880, with the usual 8px margin inside it.
  const pane = paneInsets({ left: 360, right: 880 }, viewport.width)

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

  it('never moves beside the card into the list pane', () => {
    // The card fills the thread column, so "left of it" is the list pane.
    const card = { left: 380, right: 860, top: 220, bottom: 500 }
    const placement = placeMenuBesideLift(
      { left: 520, right: 520, top: 300, bottom: 300 },
      card,
      menu,
      viewport,
      pane,
    )
    expect(placement.left).toBeGreaterThanOrEqual(368)
    expect(placement.left + menu.width).toBeLessThanOrEqual(872)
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

describe('menus inside one pane of the split layout', () => {
  const viewport = { width: 880, height: 760 }
  const menu = { width: 296, height: 200 }
  const pane = paneInsets({ left: 360, right: 880 }, viewport.width)

  it('keeps an 8px margin inside the pane', () => {
    expect(pane).toEqual({ top: 0, right: 8, bottom: 0, left: 368 })
  })

  it('aligns around the pane midline, not the window midline', () => {
    // x 500 is right of the window midline (440) but left of the pane's (620).
    const placement = placeAnchoredMenu(
      { left: 500, right: 500, top: 300, bottom: 300 },
      menu,
      viewport,
      pane,
    )
    expect(placement).toMatchObject({ left: 500, originX: 'left' })
  })

  it('clamps a right-aligned menu to the pane left edge', () => {
    const placement = placeAnchoredMenu(
      { left: 640, right: 640, top: 300, bottom: 300 },
      menu,
      viewport,
      pane,
    )
    expect(placement).toMatchObject({ left: 368, originX: 'right' })
  })

  it('keeps the window midline when there are no pane bounds', () => {
    expect(
      placeAnchoredMenu(
        { left: 500, right: 500, top: 300, bottom: 300 },
        menu,
        viewport,
      ),
    ).toMatchObject({ left: 204, originX: 'right' })
  })
})

describe('menus clear of the status bar and navigation bar', () => {
  const viewport = { width: 400, height: 800 }
  const menu = { width: 240, height: 300 }
  const safe = { top: 32, bottom: 24 }

  it('keeps the usual margin past each safe area', () => {
    expect(withSafeArea(undefined, safe)).toEqual({
      top: 40,
      right: 0,
      bottom: 32,
      left: 0,
    })
  })

  it('keeps pane edges and the larger of two top or bottom insets', () => {
    expect(
      withSafeArea({ top: 60, right: 8, bottom: 0, left: 368 }, safe),
    ).toEqual({ top: 60, right: 8, bottom: 32, left: 368 })
  })

  it('never places a menu under the status bar', () => {
    const placement = placeAnchoredMenu(
      { left: 100, right: 100, top: 700, bottom: 700 },
      { width: 240, height: 690 },
      viewport,
      withSafeArea(undefined, safe),
    )
    expect(placement.top).toBe(40)
  })

  it('never places a menu under the navigation bar', () => {
    const placement = placeAnchoredMenu(
      { left: 100, right: 100, top: 600, bottom: 600 },
      menu,
      viewport,
      withSafeArea(undefined, safe),
    )
    // Below has 768 - 600 = 168, above has 560: it opens above.
    expect(placement).toMatchObject({ placement: 'above', top: 296 })
    const low = placeAnchoredMenu(
      { left: 100, right: 100, top: 400, bottom: 400 },
      menu,
      viewport,
      withSafeArea(undefined, safe),
    )
    expect(low.top + menu.height).toBeLessThanOrEqual(viewport.height - 32)
  })

  it('keeps a menu beside a lifted row inside the safe areas', () => {
    const placement = placeMenuBesideLift(
      { left: 100, right: 100, top: 700, bottom: 700 },
      { left: 16, right: 384, top: 650, bottom: 760 },
      menu,
      viewport,
      withSafeArea(undefined, safe),
    )
    expect(placement.top).toBeGreaterThanOrEqual(40)
    expect(placement.top + menu.height).toBeLessThanOrEqual(768)
  })
})

describe('anchored menu content', () => {
  it('stays closed when it has neither rows nor a header', () => {
    expect(anchoredMenuHasContent(0, false)).toBe(false)
    expect(anchoredMenuHasContent(0, true)).toBe(true)
    expect(anchoredMenuHasContent(1, false)).toBe(true)
  })
})
