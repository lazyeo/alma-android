// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../i18n'
import type { AlmaApi } from '../relay'
import {
  PastConversationsButton,
  PastConversationsContext,
  usePastConversations,
  type PastConversations,
} from './PastConversations'
import type { PastMainResult } from './pastMain'

afterEach(cleanup)

function OpenedThread() {
  const { desktopId, threadId } = useParams()
  return (
    <output data-testid="opened">
      {desktopId}/{threadId}
    </output>
  )
}

function renderButton(result: PastMainResult | undefined) {
  const conversations: PastConversations = {
    result,
    refresh: vi.fn(async () => {}),
  }
  render(
    <LanguageProvider>
      <MemoryRouter initialEntries={['/d/home/alma']}>
        <Routes>
          <Route
            path="/d/:desktopId/alma"
            element={
              <PastConversationsContext.Provider
                value={{ desktopId: 'home', conversations }}
              >
                <PastConversationsButton />
              </PastConversationsContext.Provider>
            }
          />
          <Route
            path="/d/:desktopId/threads/:threadId"
            element={<OpenedThread />}
          />
        </Routes>
      </MemoryRouter>
    </LanguageProvider>,
  )
  return conversations
}

const entries: PastMainResult = {
  status: 'ok',
  threads: [
    {
      threadId: 't-2',
      until: new Date(2026, 10, 20, 12).toISOString(),
      title: 'Trip plans',
    },
    { threadId: 't-1', until: '', title: '' },
  ],
}

describe('PastConversationsButton', () => {
  it.each<[string, PastMainResult | undefined]>([
    ['not loaded', undefined],
    ['unsupported', { status: 'unsupported' }],
    ['empty', { status: 'ok', threads: [] }],
  ])('renders nothing when %s', (_, result) => {
    renderButton(result)
    expect(
      screen.queryByRole('button', { name: 'Show past conversations' }),
    ).toBeNull()
  })

  it('lists past conversations and opens one as a normal thread', () => {
    const conversations = renderButton(entries)
    fireEvent.click(
      screen.getByRole('button', { name: 'Show past conversations' }),
    )
    expect(conversations.refresh).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog', { name: 'Past conversations' }))
    expect(screen.getByText('Trip plans')).toBeTruthy()
    expect(screen.getByText('Until Nov 20, 2026')).toBeTruthy()
    // An empty title falls back; a missing date leaves no second line.
    const untitled = screen.getByText('Untitled thread')
    expect(untitled.parentElement?.querySelector('small')).toBeNull()

    fireEvent.click(screen.getByText('Trip plans'))
    expect(screen.getByTestId('opened').textContent).toBe('home/t-2')
  })
})

describe('usePastConversations', () => {
  const apiWith = (getPersonalPast: () => Promise<PastMainResult>) =>
    ({ getPersonalPast: vi.fn(getPersonalPast) }) as unknown as AlmaApi & {
      getPersonalPast: ReturnType<typeof vi.fn>
    }

  it('waits until enabled, then loads once', async () => {
    const api = apiWith(async () => entries)
    const { result, rerender } = renderHook(
      ({ enabled }) => usePastConversations(api, enabled),
      { initialProps: { enabled: false } },
    )
    expect(api.getPersonalPast).not.toHaveBeenCalled()
    await act(async () => rerender({ enabled: true }))
    expect(api.getPersonalPast).toHaveBeenCalledTimes(1)
    expect(result.current.result).toEqual(entries)
    await act(async () => rerender({ enabled: true }))
    expect(api.getPersonalPast).toHaveBeenCalledTimes(1)
  })

  it('stops asking an older desktop and keeps the list on a failure', async () => {
    const old = apiWith(async () => ({ status: 'unsupported' }))
    const { result } = renderHook(() => usePastConversations(old, true))
    await act(async () => {})
    expect(result.current.result).toEqual({ status: 'unsupported' })
    await act(() => result.current.refresh())
    expect(old.getPersonalPast).toHaveBeenCalledTimes(1)

    let fail = false
    const flaky = apiWith(async () => {
      if (fail) throw new Error('offline')
      return entries
    })
    const second = renderHook(() => usePastConversations(flaky, true))
    await act(async () => {})
    fail = true
    await act(() => second.result.current.refresh())
    expect(second.result.current.result).toEqual(entries)
  })
})
