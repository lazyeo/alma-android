// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AlmaApi } from '../relay/almaApi'
import { AgentsSearch } from './AgentsSearch'
import type { AgentWorkspaceModel } from './model'

vi.mock('./HerdrProvider', () => ({
  useHerdr: () => ({ apiFor: () => undefined }),
}))
vi.mock('./AgentsManage', () => ({ useAgentsManage: () => ({}) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))

const workspaces: AgentWorkspaceModel[] = [
  {
    id: 'workspace',
    label: 'Mobile',
    panes: [
      {
        id: 'one',
        workspaceId: 'workspace',
        agent: 'Agent',
        status: 'idle',
        title: 'Mobile client',
      },
      {
        id: 'two',
        workspaceId: 'workspace',
        agent: 'Agent',
        status: 'idle',
        title: 'Other pane',
      },
    ],
  },
]

function setup(response: unknown, status = 200, data = workspaces) {
  const fetch = vi.fn<AlmaApi['tunnel']['fetch']>().mockResolvedValue({
    status,
    headers: {},
    json: async <T,>() => response as T,
    text: async () => 'Not Found',
    bytes: async () => new Uint8Array(),
  })
  const api = new AlmaApi({ fetch, openWebSocket: vi.fn() })
  const view = (target: AlmaApi) => (
    <MemoryRouter>
      <AgentsSearch api={target} desktopId="desktop" workspaces={data}>
        <p>Normal pane list</p>
      </AgentsSearch>
    </MemoryRouter>
  )
  const { rerender } = render(view(api))
  const selectRemote = () =>
    rerender(view(api.forHerdrComputer('1234567890abcdef')))
  const search = (query: string) =>
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: query },
    })
  return { fetch, search, selectRemote }
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Herdr search', () => {
  it('shows a highlighted snippet on the current pane row and skips missing panes', async () => {
    const { search, fetch } = setup({
      hits: [
        { pane: 'one', snippet: '…fix a+B here…' },
        { pane: 'closed', snippet: 'a+b in a closed pane' },
      ],
    })
    search('  A+B  ')
    await advance(250)
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/herdr/search?q=A%2BB')
    const row = screen.getByRole('link', { name: /Mobile client/ })
    expect(row.querySelector('mark')?.textContent).toBe('a+B')
    expect(screen.queryByText(/closed pane|Other pane/)).toBeNull()
  })

  it('shows a search failure for a search_failed response', async () => {
    const { search } = setup({ hits: [], error: { code: 'search_failed' } })
    search('mobile')
    await advance(250)
    expect(screen.getByText('agents.search.failed')).toBeTruthy()
    expect(screen.queryByText('agents.search.noMatches')).toBeNull()
  })

  it('keeps filtering local titles after a 404', async () => {
    const { search, fetch } = setup(undefined, 404)
    search(' mobile ')
    await advance(250)
    expect(screen.getByRole('link', { name: /Mobile client/ })).toBeTruthy()
    expect(screen.getByText('agents.search.titleOnly')).toBeTruthy()
    search('other')
    await advance(250)
    expect(screen.getByRole('link', { name: /Other pane/ })).toBeTruthy()
    expect(screen.queryByText('Mobile client')).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses the same trimmed, capped query for requests and fallback titles', async () => {
    const title = 'a'.repeat(199)
    const data = [
      { ...workspaces[0], panes: [{ ...workspaces[0].panes[0], title }] },
    ]
    const { search, fetch } = setup(undefined, 404, data)
    search(`${title} extra`)
    await advance(250)
    expect(fetch.mock.calls[0]?.[0]).toBe(`/api/herdr/search?q=${title}`)
    expect(screen.getByRole('link', { name: new RegExp(title) })).toBeTruthy()
  })

  it('cancels a pending search when switching to a remote computer', async () => {
    const { search, fetch, selectRemote } = setup({ hits: [] })
    search('mobile')
    selectRemote()
    await advance(250)
    expect(fetch).not.toHaveBeenCalled()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.getByText('Normal pane list')).toBeTruthy()
  })

  it('waits for editing to pause, skips short input and caps the trimmed query', async () => {
    const { search, fetch } = setup({ hits: [] })
    search(' x ')
    await advance(250)
    expect(fetch).not.toHaveBeenCalled()
    search('xy')
    await advance(200)
    const query = 'a'.repeat(200)
    search(`  ${query}extra  `)
    await advance(249)
    expect(fetch).not.toHaveBeenCalled()
    await advance(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]?.[0]).toBe(`/api/herdr/search?q=${query}`)
  })
})
