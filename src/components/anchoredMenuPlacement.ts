export interface MenuRect {
  left: number
  right: number
  top: number
  bottom: number
}

/** Slack beyond which a trigger counts as wider than what it shows. */
const CONTENT_SLACK = 48

/**
 * Full-width triggers (a header subtitle, the desktop strip) show their
 * content in only part of the box; aligning to the box edge would push the
 * menu away from what was tapped. Narrows the anchor to the content when the
 * trigger is clearly wider than it.
 */
export function narrowAnchorToContent(
  trigger: MenuRect,
  children: MenuRect[],
): MenuRect {
  const visible = children.filter((child) => child.right > child.left)
  if (!visible.length) return trigger
  const left = Math.min(...visible.map((child) => child.left))
  const right = Math.max(...visible.map((child) => child.right))
  if (trigger.right - trigger.left - (right - left) < CONTENT_SLACK)
    return trigger
  return { ...trigger, left, right }
}

export interface MenuSize {
  width: number
  height: number
}

export interface ViewportSize {
  width: number
  height: number
}

export interface ViewportInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface AnchoredMenuPlacement {
  left: number
  top: number
  placement: 'above' | 'below'
  originX: 'left' | 'right'
}

const OFFSET = 4
const DEFAULT_MARGIN = 8

/**
 * Insets that keep a menu inside one pane (the thread pane of the split
 * layout), with the usual margin inside the pane's left and right edges.
 */
export function paneInsets(
  pane: { left: number; right: number },
  viewportWidth: number,
): ViewportInsets {
  return {
    top: 0,
    right: Math.max(0, viewportWidth - pane.right) + DEFAULT_MARGIN,
    bottom: 0,
    left: Math.max(0, pane.left) + DEFAULT_MARGIN,
  }
}

/** The status bar and navigation bar heights, as `--safe-top` and `--safe-bottom` resolve. */
export interface SafeArea {
  top: number
  bottom: number
}

/**
 * Adds the system bars to a menu's insets, with the usual margin past each,
 * so an edge-to-edge window never draws the menu under the status bar or
 * the gesture bar. Pane edges are kept as they are.
 */
export function withSafeArea(
  insets: ViewportInsets | undefined,
  safe: SafeArea,
): ViewportInsets {
  const base = insets ?? { top: 0, right: 0, bottom: 0, left: 0 }
  return {
    ...base,
    top: Math.max(base.top, safe.top + DEFAULT_MARGIN),
    bottom: Math.max(base.bottom, safe.bottom + DEFAULT_MARGIN),
  }
}

export function placeAnchoredMenu(
  anchor: MenuRect,
  menu: MenuSize,
  viewport: ViewportSize,
  insets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 },
): AnchoredMenuPlacement {
  const minLeft = Math.max(DEFAULT_MARGIN, insets.left)
  const maxRight = viewport.width - Math.max(DEFAULT_MARGIN, insets.right)
  const minTop = Math.max(DEFAULT_MARGIN, insets.top)
  const maxBottom = viewport.height - Math.max(DEFAULT_MARGIN, insets.bottom)
  const spaceBelow = maxBottom - anchor.bottom
  const spaceAbove = anchor.top - minTop
  const placement =
    spaceBelow >= menu.height + OFFSET || spaceBelow >= spaceAbove
      ? 'below'
      : 'above'
  // The midline of the room the menu may use: the window's, or a pane's
  // when insets bound it, so a press in the thread pane never pulls the menu
  // into the list pane.
  const alignRight = anchor.right > (minLeft + maxRight) / 2
  const desiredLeft = alignRight ? anchor.right - menu.width : anchor.left
  const left = Math.min(
    Math.max(desiredLeft, minLeft),
    Math.max(minLeft, maxRight - menu.width),
  )
  const desiredTop =
    placement === 'below'
      ? anchor.bottom + OFFSET
      : anchor.top - menu.height - OFFSET
  const top = Math.min(
    Math.max(desiredTop, minTop),
    Math.max(minTop, maxBottom - menu.height),
  )
  return {
    left,
    top,
    placement,
    originX: alignRight ? 'right' : 'left',
  }
}

/** Lifted copies grow by this much (scale and the -2px raise) past the row. */
const LIFT_CLEARANCE = 6

/**
 * With a lifted row on screen the menu sits above or below the row, never
 * on it; the horizontal anchor (the press point) is kept.
 */
export function anchorBesideLift(anchor: MenuRect, lift: MenuRect): MenuRect {
  return {
    left: anchor.left,
    right: anchor.right,
    top: lift.top - LIFT_CLEARANCE,
    bottom: lift.bottom + LIFT_CLEARANCE,
  }
}

function overlaps(a: MenuRect, b: MenuRect) {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  )
}

/**
 * Places a menu next to a lifted row or preview card without covering it:
 * above or below first, keeping the press x; when the lift leaves too little
 * room for that (a tall preview card on a wide screen), beside it on the side
 * nearer the press. With no room anywhere the menu keeps the vertical spot
 * and covers part of the lift: the menu is what the user acts on.
 */
export function placeMenuBesideLift(
  anchor: MenuRect,
  lift: MenuRect,
  menu: MenuSize,
  viewport: ViewportSize,
  insets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 },
): AnchoredMenuPlacement {
  const vertical = placeAnchoredMenu(
    anchorBesideLift(anchor, lift),
    menu,
    viewport,
    insets,
  )
  const cleared = {
    left: lift.left - LIFT_CLEARANCE,
    right: lift.right + LIFT_CLEARANCE,
    top: lift.top - LIFT_CLEARANCE,
    bottom: lift.bottom + LIFT_CLEARANCE,
  }
  const box = (left: number, top: number) => ({
    left,
    right: left + menu.width,
    top,
    bottom: top + menu.height,
  })
  if (!overlaps(box(vertical.left, vertical.top), cleared)) return vertical

  const minLeft = Math.max(DEFAULT_MARGIN, insets.left)
  const maxRight = viewport.width - Math.max(DEFAULT_MARGIN, insets.right)
  const minTop = Math.max(DEFAULT_MARGIN, insets.top)
  const maxBottom = viewport.height - Math.max(DEFAULT_MARGIN, insets.bottom)
  const top = Math.min(
    Math.max(cleared.top, minTop),
    Math.max(minTop, maxBottom - menu.height),
  )
  const right = cleared.right + OFFSET
  const left = cleared.left - OFFSET - menu.width
  const sides = [
    right + menu.width <= maxRight
      ? {
          left: right,
          top,
          placement: 'below' as const,
          originX: 'left' as const,
        }
      : undefined,
    left >= minLeft
      ? { left, top, placement: 'below' as const, originX: 'right' as const }
      : undefined,
  ]
  const pressRight = anchor.left > (lift.left + lift.right) / 2
  const [first, second] = pressRight ? sides : [sides[1], sides[0]]
  return first ?? second ?? vertical
}

/** A menu with no rows and no header would open as an empty shell. */
export function anchoredMenuHasContent(itemCount: number, hasHeader: boolean) {
  return itemCount > 0 || hasHeader
}
