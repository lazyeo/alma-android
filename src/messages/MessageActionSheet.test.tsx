// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Copy, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OVERLAY_EXIT_FALLBACK_MS } from '../components/useAnimatedOverlay'
import { LanguageProvider } from '../i18n'
import type { LayoutMode } from '../layout/splitLayout'
import { resetOverlayStackForTests } from '../overlayStack'
import { MessageActionSheet, type MessageAction } from './MessageActionSheet'

const layout = vi.hoisted(() => ({ mode: 'single' as LayoutMode }))
vi.mock('../layout/useLayoutMode', () => ({
  useLayoutMode: () => layout.mode,
}))

// The real sheet closes through its exit animation; a stand-in keeps the
// title, class and close path visible without timers.
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({
    title,
    className,
    onClose,
    children,
  }: {
    title: string
    className?: string
    onClose: () => void
    children: ReactNode
  }) => (
    <section aria-label={title} className={className}>
      <button data-testid="sheet-close" onClick={onClose} />
      <div className="sheet-body">{children}</div>
    </section>
  ),
}))

afterEach(() => {
  cleanup()
  layout.mode = 'single'
})

function action(overrides: Partial<MessageAction> = {}): MessageAction {
  return {
    id: 'copy',
    icon: Copy,
    label: 'Copy text',
    onSelect: vi.fn(),
    ...overrides,
  }
}

function sheet(props: Partial<Parameters<typeof MessageActionSheet>[0]>) {
  return render(
    <LanguageProvider>
      <MessageActionSheet actions={[]} onClose={vi.fn()} {...props} />
    </LanguageProvider>,
  )
}

function actionButtons(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>('.sheet-body > button'),
  )
}

describe('MessageActionSheet', () => {
  it('draws the actions in the given order inside the action sheet', () => {
    const { container } = sheet({
      actions: [
        action({ id: 'a', label: 'First' }),
        action({ id: 'b', label: 'Second' }),
        action({ id: 'c', label: 'Third' }),
      ],
    })
    expect(
      screen.getByRole('region', { name: 'Message actions' }).className,
    ).toBe('action-sheet')
    expect(actionButtons(container).map((b) => b.textContent)).toEqual([
      'First',
      'Second',
      'Third',
    ])
    expect(
      actionButtons(container)[0].querySelector('svg[aria-hidden="true"]'),
    ).toBeTruthy()
  })

  it('uses a given title instead of the default', () => {
    sheet({ title: 'Herdr message' })
    expect(screen.getByRole('region', { name: 'Herdr message' })).toBeTruthy()
  })

  it('runs an action when it is pressed', () => {
    const onSelect = vi.fn()
    sheet({ actions: [action({ onSelect })] })
    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }))
    expect(onSelect).toHaveBeenCalledOnce()
  })

  it('marks a danger action with the destructive text tone only', () => {
    const { container } = sheet({
      actions: [
        action(),
        action({ id: 'rewind', icon: Trash2, label: 'Rewind', tone: 'danger' }),
      ],
    })
    const [plain, danger] = actionButtons(container)
    expect(plain.className).toBe('')
    expect(danger.className).toBe('danger-text')
  })

  it('shows a busy spinner on a pending action and keeps it from running again', () => {
    const onSelect = vi.fn()
    const { container } = sheet({
      actions: [action({ pending: true, onSelect })],
    })
    const [button] = actionButtons(container)
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.querySelector('.spinner')).toBeTruthy()
    fireEvent.click(button)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('disables an unavailable action without marking it busy', () => {
    const { container } = sheet({ actions: [action({ disabled: true })] })
    const [button] = actionButtons(container)
    expect(button.disabled).toBe(true)
    expect(button.hasAttribute('aria-busy')).toBe(false)
    expect(button.querySelector('.spinner')).toBeNull()
  })

  it('draws the header above the actions', () => {
    const { container } = sheet({
      header: <div className="quick-reactions" />,
      actions: [action()],
    })
    const body = container.querySelector('.sheet-body')!
    expect(body.firstElementChild?.className).toBe('quick-reactions')
  })

  it('closes through the sheet', () => {
    const onClose = vi.fn()
    sheet({ onClose })
    fireEvent.click(screen.getByTestId('sheet-close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('stays a sheet in the split layout when no press point is given', () => {
    layout.mode = 'split'
    sheet({ actions: [action()] })
    expect(screen.getByRole('region', { name: 'Message actions' })).toBeTruthy()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('stays a sheet on a phone even with a press point', () => {
    sheet({ actions: [action()], anchorPoint: { x: 40, y: 40 } })
    expect(screen.getByRole('region', { name: 'Message actions' })).toBeTruthy()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('MessageActionSheet in the split layout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetOverlayStackForTests()
    layout.mode = 'split'
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const point = { x: 400, y: 300 }
  const menu = () => screen.getByRole('menu', { name: 'Message actions' })
  const rows = () => screen.getAllByRole('menuitem') as HTMLButtonElement[]
  /** Rows and separators in drawn order, separators as '|'. */
  const shape = () =>
    [...menu().children].map((node) =>
      node.getAttribute('role') === 'separator'
        ? '|'
        : node.getAttribute('role') === 'menuitem'
          ? node.textContent
          : node.className,
    )

  it('keeps the menu inside the thread pane, not the whole window', () => {
    // Unfolded inner display: list pane 0-360, thread pane 360-880.
    const pane = document.createElement('main')
    pane.className = 'split-main'
    document.body.append(pane)
    const box = (left: number, top: number, width: number, height: number) =>
      ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect
    const rect = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this === pane) return box(360, 0, 520, 760)
        if (this.classList.contains('anchored-menu')) return box(0, 0, 296, 200)
        return box(0, 0, 0, 0)
      })
    const previousFromPoint = document.elementsFromPoint
    document.elementsFromPoint = () => [pane]
    vi.stubGlobal('innerWidth', 880)
    vi.stubGlobal('innerHeight', 760)
    try {
      // x 500 is past the window midline (440) but left of the pane's.
      sheet({ actions: [action()], anchorPoint: { x: 500, y: 300 } })
      expect(menu().style.left).toBe('500px')
    } finally {
      rect.mockRestore()
      document.elementsFromPoint = previousFromPoint
      vi.unstubAllGlobals()
      pane.remove()
    }
  })

  it('places the menu again when the window or the menu resizes', () => {
    let menuHeight = 200
    const rect = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const height = this.classList.contains('anchored-menu') ? menuHeight : 0
        const width = height ? 296 : 0
        return {
          left: 0,
          top: 0,
          width,
          height,
          right: width,
          bottom: height,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect
      })
    const observed: ResizeObserverCallback[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observed.push(callback)
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.stubGlobal('innerWidth', 880)
    vi.stubGlobal('innerHeight', 760)
    try {
      // Right of the midline: right-aligned to the press, 700 - 296.
      sheet({ actions: [action()], anchorPoint: { x: 700, y: 700 } })
      expect(menu().style.left).toBe('404px')
      expect(menu().style.top).toBe('496px')

      vi.stubGlobal('innerWidth', 500)
      act(() => {
        window.dispatchEvent(new Event('resize'))
      })
      // Clamped to the narrower window: 500 - 8 - 296.
      expect(menu().style.left).toBe('196px')

      // A row went away: the shorter menu moves down to stay above the press.
      menuHeight = 100
      act(() => {
        for (const callback of observed) callback([], {} as ResizeObserver)
      })
      expect(menu().style.top).toBe('596px')
    } finally {
      rect.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('opens an anchored menu instead of the sheet', () => {
    sheet({ actions: [action()], anchorPoint: point })
    expect(menu().classList.contains('message-action-menu')).toBe(true)
    expect(screen.queryByRole('region')).toBeNull()
    expect(rows().map((row) => row.textContent)).toEqual(['Copy text'])
  })

  it('keeps the reaction row on top and separates groups and danger', () => {
    sheet({
      anchorPoint: point,
      header: <div className="quick-reactions" />,
      actions: [
        action({ id: 'quote', label: 'Quote', group: 'respond' }),
        action({ id: 'branch', label: 'Branch', group: 'respond' }),
        action({ id: 'copy', label: 'Copy', group: 'text' }),
        action({ id: 'share', label: 'Share', group: 'text' }),
        action({
          id: 'delete',
          label: 'Delete',
          group: 'danger',
          tone: 'danger',
          icon: Trash2,
        }),
      ],
    })
    expect(shape()).toEqual([
      'quick-reactions',
      '|',
      'Quote',
      'Branch',
      '|',
      'Copy',
      'Share',
      '|',
      'Delete',
    ])
    const danger = rows().at(-1)!
    expect(danger.classList.contains('destructive')).toBe(true)
  })

  it('puts a divider before an ungrouped danger action', () => {
    sheet({
      anchorPoint: point,
      actions: [
        action(),
        action({ id: 'rewind', label: 'Rewind', tone: 'danger' }),
      ],
    })
    expect(shape()).toEqual(['Copy text', '|', 'Rewind'])
  })

  it('shows a busy spinner on a pending action and keeps it from running', () => {
    const onSelect = vi.fn()
    sheet({
      anchorPoint: point,
      actions: [
        action({ id: 'rewind', label: 'Rewind', pending: true, onSelect }),
      ],
    })
    const [row] = rows()
    expect(row.disabled).toBe(true)
    expect(row.getAttribute('aria-busy')).toBe('true')
    expect(row.querySelector('.spinner')).toBeTruthy()
    fireEvent.click(row)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('disables an unavailable action without marking it busy', () => {
    sheet({ anchorPoint: point, actions: [action({ disabled: true })] })
    const [row] = rows()
    expect(row.disabled).toBe(true)
    expect(row.hasAttribute('aria-busy')).toBe(false)
  })

  it('closes once when the host closes it from the action', () => {
    const onClose = vi.fn()
    function Host() {
      const [open, setOpen] = useState(true)
      return open ? (
        <MessageActionSheet
          anchorPoint={point}
          actions={[
            // Like Rewind opening its own sheet: the host drops the menu.
            action({
              id: 'rewind',
              label: 'Rewind',
              onSelect: () => setOpen(false),
            }),
          ]}
          onClose={() => {
            onClose()
            setOpen(false)
          }}
        />
      ) : null
    }
    render(
      <LanguageProvider>
        <Host />
      </LanguageProvider>,
    )
    fireEvent.click(rows()[0])
    act(() => {
      vi.advanceTimersByTime(OVERLAY_EXIT_FALLBACK_MS)
    })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes after its exit when the action leaves closing to it', () => {
    const onClose = vi.fn()
    const onSelect = vi.fn()
    sheet({ anchorPoint: point, actions: [action({ onSelect })], onClose })
    fireEvent.click(rows()[0])
    expect(onSelect).toHaveBeenCalledOnce()
    act(() => {
      vi.advanceTimersByTime(OVERLAY_EXIT_FALLBACK_MS)
    })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    sheet({ anchorPoint: point, actions: [action()], onClose })
    fireEvent.keyDown(window, { key: 'Escape' })
    act(() => {
      vi.advanceTimersByTime(OVERLAY_EXIT_FALLBACK_MS)
    })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
