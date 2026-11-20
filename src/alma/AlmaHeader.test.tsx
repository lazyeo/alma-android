// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../i18n'
import type { PersonalAgentState } from '../screens/personalAgent'
import { AlmaHeader } from './AlmaHeader'
import { AlmaPresenceContext, presenceFace } from './AlmaPresence'
import { PastConversationsContext } from './PastConversations'

let split = false
beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: split,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})
afterEach(() => {
  split = false
  cleanup()
})

const ready = (
  pendingApprovals = 0,
  running = 0,
  mood?: string,
): PersonalAgentState => ({
  status: 'ready',
  personal: {
    threadId: 'main',
    today: { spentUsd: 0, budgetUsd: null, over: false },
    running,
    pendingApprovals,
  },
  ...(mood ? { vitals: { mood } } : {}),
})

function renderHeader(
  state: PersonalAgentState,
  props: {
    generating?: boolean
    onBack?: () => void
    files?: { count: number; onOpen: () => void }
  } = {},
) {
  return render(
    <LanguageProvider>
      <AlmaPresenceContext.Provider
        value={{
          desktopId: 'home',
          state,
          generating: false,
          face: presenceFace(state, false),
          refresh: vi.fn(),
        }}
      >
        <AlmaHeader
          generating={props.generating ?? false}
          onBack={props.onBack}
          files={props.files}
        />
      </AlmaPresenceContext.Provider>
    </LanguageProvider>,
  )
}

describe('AlmaHeader', () => {
  it('titles the page Alma with her avatar as the flight target', () => {
    const { container } = renderHeader(ready())
    expect(screen.getByRole('heading', { name: 'Alma' })).toBeTruthy()
    const avatar = container.querySelector('.alma-avatar-flight')!
    expect(avatar.getAttribute('data-alma-avatar')).toBe('header')
    expect(avatar.nextElementSibling?.className).toBe('alma-heading')
    expect(container.querySelector('.alma-status')).toBeNull()
  })

  it('reports thinking from the open thread before anything else', () => {
    const { container } = renderHeader(ready(2, 1, 'happy'), {
      generating: true,
    })
    expect(screen.getByText('thinking…')).toBeTruthy()
    expect(container.querySelector('svg')?.dataset.activity).toBe('thinking')
  })

  it('shows waiting approvals, then work, then mood', () => {
    renderHeader(ready(3))
    expect(screen.getByText('3 things need your OK')).toBeTruthy()
    cleanup()
    renderHeader(ready(0, 2))
    expect(screen.getByText('working on 2 things')).toBeTruthy()
    cleanup()
    const { container } = renderHeader(ready(0, 0, 'happy'))
    expect(screen.getByText('Happy')).toBeTruthy()
    expect(container.querySelector('svg')?.dataset.mood).toBe('happy')
  })

  it('offers Back only when the layout needs it', () => {
    const onBack = vi.fn()
    renderHeader(ready(), { onBack })
    fireEvent.click(screen.getByRole('button', { name: 'Back to threads' }))
    expect(onBack).toHaveBeenCalledOnce()
    cleanup()
    renderHeader(ready())
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('leaves her face to the dock on split layouts and clears room for it', () => {
    split = true
    const { container } = renderHeader(ready(1, 1, 'happy'))
    const header = container.querySelector('header')!
    expect(header.classList.contains('docked')).toBe(true)
    expect(container.querySelector('.alma-avatar')).toBeNull()
    expect(container.querySelector('[data-alma-avatar]')).toBeNull()
    expect(screen.getByText('Alma')).toBeTruthy()
    expect(screen.getByText('1 thing needs your OK')).toBeTruthy()
  })

  it('keeps her face in the phone header', () => {
    const { container } = renderHeader(ready())
    expect(
      container.querySelector('header')!.classList.contains('docked'),
    ).toBe(false)
    expect(container.querySelectorAll('.alma-avatar')).toHaveLength(1)
  })

  it('has no menu while there is no thread to list files for', () => {
    renderHeader(ready())
    expect(screen.queryByRole('button', { name: 'Thread menu' })).toBeNull()
  })

  it('opens the thread files from the trailing menu, like a normal thread', () => {
    const onOpen = vi.fn()
    const { container } = renderHeader(ready(), {
      files: { count: 2, onOpen },
    })
    const trigger = screen.getByRole('button', { name: 'Thread menu' })
    expect(trigger.closest('.detail-actions')?.parentElement).toBe(
      container.querySelector('header'),
    )
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Files (2)' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('still offers Files before any file is known', () => {
    renderHeader(ready(), { files: { count: 0, onOpen: vi.fn() } })
    fireEvent.click(screen.getByRole('button', { name: 'Thread menu' }))
    expect(screen.getByRole('menuitem', { name: 'Files' })).toBeTruthy()
  })

  it('ends with the past conversations entry when there are some', () => {
    const { container } = render(
      <LanguageProvider>
        <MemoryRouter>
          <PastConversationsContext.Provider
            value={{
              desktopId: 'home',
              conversations: {
                result: {
                  status: 'ok',
                  threads: [{ threadId: 'old', until: '', title: 'Old' }],
                },
                refresh: vi.fn(async () => {}),
              },
            }}
          >
            <AlmaHeader generating={false} />
          </PastConversationsContext.Provider>
        </MemoryRouter>
      </LanguageProvider>,
    )
    const button = screen.getByRole('button', {
      name: 'Show past conversations',
    })
    expect(container.querySelector('header')!.lastElementChild).toBe(
      button.parentElement,
    )
  })
})
