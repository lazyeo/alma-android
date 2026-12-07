// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Copy, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../i18n'
import { MessageActionSheet, type MessageAction } from './MessageActionSheet'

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

afterEach(cleanup)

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
})
