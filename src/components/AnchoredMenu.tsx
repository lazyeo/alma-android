import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'
import { Check, LoaderCircle } from 'lucide-react'
import { createPortal } from 'react-dom'
import { haptic } from '../haptics'
import { shouldFinishOverlayClose } from '../overlayClosing'
import {
  anchoredMenuHasContent,
  narrowAnchorToContent,
  placeAnchoredMenu,
  paneInsets,
  placeMenuBesideLift,
  withSafeArea,
  type MenuRect,
} from './anchoredMenuPlacement'
import { useAnimatedOverlay } from './useAnimatedOverlay'
import { safeAreaPx, useLongPressLift } from './longPressLift'

export type AnchoredMenuItem =
  | { type: 'separator'; key?: string }
  | {
      type?: 'item'
      key: string
      label: string
      detail?: ReactNode
      ariaLabel?: string
      icon?: ReactNode
      checked?: boolean
      destructive?: boolean
      /** Picking it removes or moves the pressed row; destructive implies it. */
      removesAnchor?: boolean
      disabled?: boolean
      /** Running: a spinner replaces the icon and the row cannot be picked. */
      pending?: boolean
      onSelect(): void
    }

function setRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (value: T) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(value)
      else if (ref) (ref as { current: T }).current = value
    }
  }
}

export function pointAnchor(x: number, y: number): MenuRect {
  return { left: x, right: x, top: y, bottom: y }
}

export { anchorBesideLift } from './anchoredMenuPlacement'

/**
 * The left and right edges of the element matching `selector` under the
 * press point, if any; the full-screen backdrop is on top, so every layer
 * at the point is searched.
 */
function paneAt(anchor: MenuRect, selector: string) {
  const stack = document.elementsFromPoint?.(anchor.left, anchor.top) ?? []
  for (const element of stack) {
    const pane = element.closest(selector)
    if (pane) return pane.getBoundingClientRect()
  }
  return undefined
}

export function AnchoredMenu({
  open,
  onOpenChange,
  trigger,
  items,
  anchorRect,
  label,
  header,
  immediateClose = false,
  className,
  boundsSelector,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  trigger?: ReactElement
  items: AnchoredMenuItem[]
  anchorRect?: MenuRect
  label: string
  header?: ReactNode
  immediateClose?: boolean
  /** Added to the menu surface, for a host's own sizing. */
  className?: string
  /**
   * Keeps the menu within the element under the anchor that matches this
   * selector (a pane of the split layout) instead of the whole window.
   */
  boundsSelector?: string
}) {
  const menuId = useId()
  const triggerRef = useRef<HTMLElement | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })
  // Bumped when the window or the menu itself changes size (a row removed
  // while open), so the placement below runs again.
  const [resizes, setResizes] = useState(0)
  const focusedRef = useRef(false)
  const { rendered, closing, requestClose, finishClose } = useAnimatedOverlay(
    open,
    () => onOpenChange(false),
  )
  // Declared before placement so the menu can anchor beside the lifted row.
  const lift = useLongPressLift(backdropRef, rendered, closing, { dim: true })

  // An owner that drops an immediate-close menu itself (a header button such
  // as Mark done) never goes through requestClose, so the menu would stay
  // "open" though nothing is drawn: still taking Back, and its lifted copy
  // gone with the portal while the row stays hidden. Finish the close now;
  // the lift then settles the copy back onto the row from a body layer.
  useLayoutEffect(() => {
    if (!immediateClose || open || !rendered) return
    requestClose()
    finishClose()
  }, [finishClose, immediateClose, open, rendered, requestClose])

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return
    const triggerBox = triggerRef.current?.getBoundingClientRect()
    const anchor =
      anchorRect ??
      (triggerBox
        ? narrowAnchorToContent(
            {
              left: triggerBox.left,
              right: triggerBox.right,
              top: triggerBox.top,
              bottom: triggerBox.bottom,
            },
            [...(triggerRef.current?.children ?? [])].map((child) =>
              child.getBoundingClientRect(),
            ),
          )
        : undefined)
    if (!anchor) return
    // A preview card sits away from the row; the menu keeps clear of it.
    const lifted = lift.current?.card ?? lift.current?.rect
    const menuBox = menuRef.current.getBoundingClientRect()
    const size = { width: menuBox.width, height: menuBox.height }
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const pane = boundsSelector ? paneAt(anchor, boundsSelector) : undefined
    const insets = withSafeArea(
      pane ? paneInsets(pane, viewport.width) : undefined,
      safeAreaPx(),
    )
    const placement = lifted
      ? placeMenuBesideLift(anchor, lifted, size, viewport, insets)
      : placeAnchoredMenu(anchor, size, viewport, insets)
    setStyle({
      left: placement.left,
      top: placement.top,
      visibility: 'visible',
      transformOrigin: `${placement.originX} ${placement.placement === 'below' ? 'top' : 'bottom'}`,
    })
    if (focusedRef.current) return
    focusedRef.current = true
    requestAnimationFrame(() => menuRef.current?.focus())
  }, [anchorRect, boundsSelector, lift, open, rendered, resizes])

  useEffect(() => {
    if (!open) {
      focusedRef.current = false
      return
    }
    const menu = menuRef.current
    if (!menu) return
    const replace = () => setResizes((count) => count + 1)
    window.addEventListener('resize', replace)
    // Not in every test environment; the window listener still covers rotation.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(replace)
    observer?.observe(menu)
    return () => {
      window.removeEventListener('resize', replace)
      observer?.disconnect()
    }
  }, [open, rendered])

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open, requestClose])

  const renderedTrigger = isValidElement(trigger)
    ? cloneElement(trigger as ReactElement<any>, {
        ref: setRefs((trigger as any).ref, triggerRef),
        'aria-haspopup': 'menu',
        'aria-controls': open ? menuId : undefined,
        'aria-expanded': open,
        onClick: (event: React.MouseEvent) => {
          ;(trigger.props as any).onClick?.(event)
          if (!event.defaultPrevented) onOpenChange(!open)
        },
      })
    : null

  const overlay =
    rendered &&
    !(immediateClose && !open) &&
    anchoredMenuHasContent(items.length, Boolean(header))
      ? createPortal(
          <div
            ref={backdropRef}
            className={`anchored-menu-backdrop${closing ? ' closing' : ''}`}
            onPointerDown={requestClose}
            onAnimationEnd={(event) => {
              if (
                shouldFinishOverlayClose(
                  closing,
                  event.target,
                  event.currentTarget,
                )
              )
                finishClose()
            }}
          >
            <div
              id={menuId}
              ref={menuRef}
              className={`anchored-menu${className ? ` ${className}` : ''}`}
              style={style}
              role="menu"
              aria-label={label}
              tabIndex={-1}
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                const rows = [
                  ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    '[role="menuitem"]:not(:disabled)',
                  ),
                ]
                const index = rows.indexOf(
                  document.activeElement as HTMLButtonElement,
                )
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  const step = event.key === 'ArrowDown' ? 1 : -1
                  rows[(index + step + rows.length) % rows.length]?.focus()
                } else if (event.key === 'Home') {
                  event.preventDefault()
                  rows[0]?.focus()
                } else if (event.key === 'End') {
                  event.preventDefault()
                  rows.at(-1)?.focus()
                }
              }}
            >
              {header}
              {items.map((item, index) =>
                item.type === 'separator' ? (
                  <div
                    className="anchored-menu-separator"
                    role="separator"
                    key={item.key ?? `separator-${index}`}
                  />
                ) : (
                  <button
                    role="menuitem"
                    key={item.key}
                    disabled={item.disabled || item.pending}
                    aria-busy={item.pending || undefined}
                    aria-label={item.ariaLabel}
                    className={`anchored-menu-row${item.destructive ? ' destructive' : ''}`}
                    onClick={() => {
                      void haptic('selection')
                      if (item.destructive || item.removesAnchor)
                        lift.current?.fade()
                      requestClose()
                      item.onSelect()
                    }}
                  >
                    <span className="anchored-menu-icon">
                      {item.pending ? (
                        <LoaderCircle
                          size={16}
                          className="spinner"
                          aria-hidden="true"
                        />
                      ) : (
                        item.icon
                      )}
                    </span>
                    <span className="anchored-menu-label">{item.label}</span>
                    {item.detail ? (
                      <small className="anchored-menu-detail">
                        {item.detail}
                      </small>
                    ) : item.checked ? (
                      <Check className="anchored-menu-check" size={16} />
                    ) : null}
                  </button>
                ),
              )}
            </div>
          </div>,
          document.body,
        )
      : null

  return (
    <>
      {renderedTrigger}
      {overlay}
    </>
  )
}
