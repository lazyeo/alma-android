// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createNotificationDeduper,
  DEFAULT_NOTIFICATION_SETTINGS,
} from '../notifications'
import { AlmaApi, type HerdrArchivedChat } from '../relay/almaApi'
import type { TunnelResponse, TunnelSocket } from '../relay/tunnel'
import { archivedChat } from './archiveFixtures'
import {
  HerdrProvider,
  useHerdr,
  useHerdrNotificationEvents,
} from './HerdrProvider'
import type { HerdrPane } from './model'

// Node 25+ has its own global localStorage, which shadows jsdom's and is
// undefined unless Node gets a storage file; give these tests a memory store.
const storedValues = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    clear: () => storedValues.clear(),
    getItem: (key: string) => storedValues.get(key) ?? null,
    setItem: (key: string, value: string) =>
      void storedValues.set(key, String(value)),
    removeItem: (key: string) => void storedValues.delete(key),
  },
})

const recoveryPane = {
  pane_id: 'w1:p1',
  workspace_id: 'w1',
  agent: 'claude',
  agent_status: 'idle',
}
const remoteComputer = '0123456789abcdef'
const remotePrefix = `/api/herdr/computers/${remoteComputer}`

function response(body: unknown, status = 200): TunnelResponse {
  return {
    status,
    headers: {},
    bytes: async () => new Uint8Array(),
    text: async () => JSON.stringify(body),
    json: async <T,>() => body as T,
  }
}

function renderRecovery(
  routes: Record<string, () => TunnelResponse | Promise<TunnelResponse>>,
) {
  let receive: Parameters<TunnelSocket['onMessage']>[0] | undefined
  let close: (() => void) | undefined
  const fetch = vi.fn(async (path: string) => {
    const route = path.replace(/^.*\/herdr\//, '')
    if (routes[path]) return routes[path]()
    if (route === 'info' || route.endsWith('/info'))
      return response({ online: true })
    if (route === 'mutes' || route.endsWith('/mutes'))
      return response({ workspaces: [] })
    if (route === 'computers')
      return response({ computers: [{ id: remoteComputer, state: 'ready' }] })
    return response({}, 404)
  })
  const socket: TunnelSocket = {
    opened: Promise.resolve(),
    send: vi.fn(),
    onMessage: (listener) => {
      receive = listener
      return () => {
        receive = undefined
      }
    },
    onClose: (listener) => {
      close = listener
      return () => {
        close = undefined
      }
    },
    close: vi.fn(),
  }
  const api = new AlmaApi({ fetch, openWebSocket: () => socket })
  const desktop = { id: 'recovery', name: 'Mac', online: true, api }
  const hook = renderHook(() => useHerdr(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <HerdrProvider
          desktops={[desktop]}
          notificationSettings={DEFAULT_NOTIFICATION_SETTINGS}
        >
          {children}
        </HerdrProvider>
      </MemoryRouter>
    ),
  })
  return {
    ...hook,
    state: () => hook.result.current.byDesktop.recovery,
    emit: (event: object) => receive?.(JSON.stringify(event)),
    disconnect: () => close?.(),
    callsTo: (path: string) =>
      fetch.mock.calls.filter(([url]) => url === path).length,
  }
}

describe('Herdr recovery state', () => {
  beforeEach(() => localStorage.removeItem('alma.herdr.computer.recovery'))

  it('uses the local snapshot for sleeping state and probes support once', async () => {
    const view = renderRecovery({
      '/api/herdr/sleeping': () =>
        response({ panes: [{ pane_id: recoveryPane.pane_id }] }),
    })
    await waitFor(() => expect(view.state().sleepSupported).toBe(true))
    act(() =>
      view.emit({ type: 'snapshot', snapshot: { panes: [recoveryPane] } }),
    )
    expect(view.state().snapshot?.panes?.[0].sleeping).toBeUndefined()
    act(() =>
      view.emit({
        type: 'snapshot',
        snapshot: { panes: [{ ...recoveryPane, sleeping: true }] },
      }),
    )
    expect(view.state().snapshot?.panes?.[0].sleeping).toBe(true)
    expect(view.callsTo('/api/herdr/sleeping')).toBe(1)
  })

  it('hides unsupported archive and sleep features independently', async () => {
    const view = renderRecovery({})
    await waitFor(() => expect(view.state().archive).toBeNull())
    expect(view.state().archiveError).toBeFalsy()
    expect(view.state().sleepSupported).toBe(false)
  })

  it('refreshes archive on events even when the count does not change', async () => {
    let chat: HerdrArchivedChat = archivedChat
    const view = renderRecovery({
      '/api/herdr/archive': () => response({ chats: [chat] }),
    })
    await waitFor(() => expect(view.state().archive).toEqual([chat]))
    act(() => view.emit({ type: 'archived', count: 1 }))
    chat = { ...chat, title: 'Updated title' }
    act(() => view.emit({ type: 'archived', count: 1 }))
    await waitFor(() => expect(view.state().archive).toEqual([chat]))
  })

  it('keeps the last good archive on a transient error', async () => {
    let archive = response({ chats: [archivedChat] })
    const view = renderRecovery({ '/api/herdr/archive': () => archive })
    await waitFor(() => expect(view.state().archive).toEqual([archivedChat]))
    archive = response({}, 503)
    act(() => view.result.current.refreshArchive('recovery'))
    await waitFor(() => expect(view.state().archiveError).toBe(true))
    expect(view.state().archive).toEqual([archivedChat])
    archive = response({ chats: [] })
    act(() => view.result.current.refreshArchive('recovery'))
    await waitFor(() => expect(view.state().archive).toEqual([]))
    expect(view.state().archiveError).toBe(false)
  })

  it('ignores an older archive response after a newer refresh', async () => {
    let finish!: (value: TunnelResponse) => void
    const pending = new Promise<TunnelResponse>((resolve) => {
      finish = resolve
    })
    let archive = pending
    const view = renderRecovery({ '/api/herdr/archive': () => archive })
    await waitFor(() => expect(view.callsTo('/api/herdr/archive')).toBe(1))
    archive = Promise.resolve(response({ chats: [] }))
    act(() => view.result.current.refreshArchive('recovery'))
    await waitFor(() => expect(view.state().archive).toEqual([]))
    await act(async () => finish(response({ chats: [archivedChat] })))
    expect(view.state().archive).toEqual([])
  })

  it('retries recovery probes after reconnecting the local socket', async () => {
    vi.useFakeTimers()
    try {
      let archive = response({}, 503)
      let sleep = response({}, 503)
      const view = renderRecovery({
        '/api/herdr/archive': () => archive,
        '/api/herdr/sleeping': () => sleep,
      })
      await act(async () => undefined)
      expect(view.state().archiveError).toBe(true)
      expect(view.state().sleepSupported).toBeUndefined()
      archive = response({ chats: [archivedChat] })
      sleep = response({ panes: [] })
      act(() => view.disconnect())
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      expect(view.state().archive).toEqual([archivedChat])
      expect(view.state().sleepSupported).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders the remote board before the sleeping list responds', async () => {
    const view = renderRecovery({
      [`${remotePrefix}/sleeping`]: () => new Promise(() => undefined),
      [`${remotePrefix}/workspaces`]: () =>
        response({
          workspaces: [{ workspace_id: 'w1', chats: [recoveryPane] }],
        }),
    })
    await act(async () =>
      view.result.current.selectComputer('recovery', remoteComputer),
    )
    expect(view.state().snapshot?.panes?.[0].pane_id).toBe(recoveryPane.pane_id)
  })

  it('polls sleeping state on the selected remote computer', async () => {
    vi.useFakeTimers()
    try {
      let sleep = response({ panes: [{ pane_id: recoveryPane.pane_id }] })
      const view = renderRecovery({
        '/api/herdr/archive': () => response({ chats: [archivedChat] }),
        [`${remotePrefix}/archive`]: () => response({ chats: [] }),
        [`${remotePrefix}/sleeping`]: () => sleep,
        [`${remotePrefix}/workspaces`]: () =>
          response({
            workspaces: [{ workspace_id: 'w1', chats: [recoveryPane] }],
          }),
      })
      await act(async () => undefined)
      expect(view.state().archive).toEqual([archivedChat])
      await act(async () =>
        view.result.current.selectComputer('recovery', remoteComputer),
      )
      expect(view.state().computerId).toBe(remoteComputer)
      expect(view.state().archive).toEqual([])
      expect(view.state().snapshot?.panes?.[0].sleeping).toBe(true)
      sleep = response({}, 503)
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      expect(view.state().snapshot?.panes?.[0].sleeping).toBe(true)
      sleep = response({ panes: [] })
      await act(() => vi.advanceTimersByTimeAsync(10_000))
      expect(view.state().snapshot?.panes?.[0].sleeping).toBe(false)
      expect(view.callsTo(`${remotePrefix}/archive`)).toBeGreaterThan(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('useHerdrNotificationEvents', () => {
  it('includes blocked questions and completed assistant messages', async () => {
    const notify = vi.fn().mockResolvedValue(true)
    const api = {
      readHerdrPane: vi.fn().mockResolvedValue({
        read: {
          text: 'Should I run the release build?\n> 1. Yes\n  2. No',
        },
      }),
      getHerdrChat: vi.fn().mockResolvedValue({
        page: {
          items: [
            { id: 'a1', kind: 'assistant', text: 'All checks passed.\nReady.' },
          ],
        },
      }),
    }
    const { result, rerender } = renderHook(
      ({ panes }: { panes: HerdrPane[] }) =>
        useHerdrNotificationEvents({
          desktopId: 'desktop',
          desktopName: 'Mac',
          panes,
          mutedWorkspaces: [],
          pathname: '/d/desktop/agents',
          enabled: true,
          api,
          notify,
        }),
      {
        initialProps: {
          panes: [
            {
              pane_id: 'p1',
              workspace_id: 'w1',
              agent_status: 'working',
            },
          ] as HerdrPane[],
        },
      },
    )
    act(() => result.current())
    expect(notify).not.toHaveBeenCalled()

    rerender({
      panes: [
        {
          pane_id: 'p1',
          workspace_id: 'w1',
          agent_status: 'blocked',
          terminal_title_stripped: 'Release checks',
          turn_title: 'Run the release build',
        },
      ],
    })
    act(() => result.current())
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    expect(notify.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        threadTitle: 'Release checks — Run the release build',
        message: 'Should I run the release build?',
      }),
    )

    rerender({
      panes: [{ pane_id: 'p1', workspace_id: 'w1', agent_status: 'working' }],
    })
    act(() => result.current())
    rerender({
      panes: [{ pane_id: 'p1', workspace_id: 'w1', agent_status: 'done' }],
    })
    act(() => result.current())
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2))
    expect(notify.mock.calls[1][0].message).toBe('All checks passed.\nReady.')
  })

  it('falls back to chat when a blocked screen cannot be read', async () => {
    const notify = vi.fn().mockResolvedValue(true)
    const api = {
      readHerdrPane: vi.fn().mockRejectedValue(new Error('screen unavailable')),
      getHerdrChat: vi.fn().mockResolvedValue({
        page: {
          items: [
            {
              id: 'a1',
              kind: 'assistant',
              text: '\nShould I continue?\nMore detail',
            },
          ],
        },
      }),
    }
    const { result, rerender } = renderHook(
      ({ panes }: { panes: HerdrPane[] }) =>
        useHerdrNotificationEvents({
          desktopId: 'desktop',
          desktopName: 'Mac',
          panes,
          mutedWorkspaces: [],
          pathname: '/d/desktop/agents',
          enabled: true,
          api,
          notify,
        }),
      {
        initialProps: {
          panes: [
            {
              pane_id: 'p1',
              workspace_id: 'w1',
              agent_status: 'working',
            },
          ] as HerdrPane[],
        },
      },
    )
    act(() => result.current())
    rerender({
      panes: [{ pane_id: 'p1', workspace_id: 'w1', agent_status: 'blocked' }],
    })
    act(() => result.current())
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    expect(notify.mock.calls[0][0].message).toBe('Should I continue?')
  })

  it('still notifies with old copy when message fetching fails', async () => {
    const notify = vi.fn().mockResolvedValue(true)
    const api = {
      readHerdrPane: vi.fn().mockRejectedValue(new Error('offline')),
      getHerdrChat: vi.fn().mockRejectedValue(new Error('offline')),
    }
    const { result, rerender } = renderHook(
      ({ panes }: { panes: HerdrPane[] }) =>
        useHerdrNotificationEvents({
          desktopId: 'desktop',
          desktopName: 'Mac',
          panes,
          mutedWorkspaces: [],
          pathname: '/d/desktop/agents',
          enabled: true,
          api,
          notify,
        }),
      {
        initialProps: {
          panes: [
            {
              pane_id: 'p1',
              workspace_id: 'w1',
              agent_status: 'working',
            },
          ] as HerdrPane[],
        },
      },
    )
    act(() => result.current())
    rerender({
      panes: [
        {
          pane_id: 'p1',
          workspace_id: 'w1',
          agent_status: 'blocked',
          terminal_title_stripped: 'Release checks',
        },
      ],
    })
    act(() => result.current())
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    expect(notify.mock.calls[0][0].threadTitle).toBe('Release checks')
    expect(notify.mock.calls[0][0].message).toBeUndefined()
  })

  function renderEvents(api: {
    readHerdrPane: ReturnType<typeof vi.fn>
    getHerdrChat: ReturnType<typeof vi.fn>
  }) {
    const notify = vi.fn().mockResolvedValue(true)
    const dedupe = createNotificationDeduper()
    const hook = renderHook(
      ({ status }: { status: string }) =>
        useHerdrNotificationEvents({
          desktopId: 'desktop',
          desktopName: 'Mac',
          panes: [{ pane_id: 'p1', workspace_id: 'w1', agent_status: status }],
          mutedWorkspaces: [],
          pathname: '/d/desktop/agents',
          enabled: true,
          api,
          notify,
          dedupe,
        }),
      { initialProps: { status: 'working' } },
    )
    act(() => hook.result.current())
    const step = async (status: string) => {
      hook.rerender({ status })
      act(() => hook.result.current())
      // Let the async enrichment (screen + chat reads) settle.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }
    return { notify, step }
  }

  const askTool = (id: string, question: string, done = false) => ({
    id,
    kind: 'tool',
    tool: {
      name: 'AskUserQuestion',
      done,
      input: {
        questions: [
          {
            header: 'Deploy',
            question,
            options: [{ label: 'Staging' }, { label: 'Production' }],
          },
        ],
      },
    },
  })

  it('alerts once when blocked flickers away and back for the same pending tool', async () => {
    let items: unknown[] = [
      { id: 'u1', kind: 'user', text: 'ship it' },
      askTool('t1', 'Where should I deploy?'),
    ]
    const { notify, step } = renderEvents({
      readHerdrPane: vi.fn().mockResolvedValue({ read: { text: '' } }),
      getHerdrChat: vi.fn(async () => ({ page: { items } })),
    })
    await step('blocked')
    await step('working')
    await step('blocked')
    await step('idle')
    await step('blocked')
    expect(notify).toHaveBeenCalledTimes(1)

    // A new prompt is a new pending tool call and alerts again.
    items = [
      ...items.slice(0, 1),
      askTool('t1', 'Where?', true),
      askTool('t2', 'Tag it?'),
    ]
    await step('working')
    await step('blocked')
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('alerts once when done flickers without a new transcript turn', async () => {
    let items: unknown[] = [{ id: 'a1', kind: 'assistant', text: 'Done.' }]
    const { notify, step } = renderEvents({
      readHerdrPane: vi.fn(),
      getHerdrChat: vi.fn(async () => ({ page: { items } })),
    })
    await step('done')
    await step('working')
    await step('done')
    expect(notify).toHaveBeenCalledTimes(1)

    items = [
      ...items,
      { id: 'u2', kind: 'user', text: 'again' },
      { id: 'a2', kind: 'assistant', text: 'Again.' },
    ]
    await step('working')
    await step('done')
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('keeps alerting on every transition when the transcript is unavailable', async () => {
    const { notify, step } = renderEvents({
      readHerdrPane: vi.fn().mockRejectedValue(new Error('offline')),
      getHerdrChat: vi.fn().mockRejectedValue(new Error('offline')),
    })
    await step('blocked')
    await step('working')
    await step('blocked')
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('takes the blocked question word-for-word from the transcript over the screen', async () => {
    const { notify, step } = renderEvents({
      readHerdrPane: vi.fn().mockResolvedValue({
        read: {
          text: 'Where should I deploy the release candidate for t\n❯ 1. Staging\n  2. Production',
        },
      }),
      getHerdrChat: vi.fn().mockResolvedValue({
        page: {
          items: [
            askTool(
              't1',
              'Where should I deploy the release candidate for testing?',
            ),
          ],
        },
      }),
    })
    await step('blocked')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0].message).toBe(
      'Where should I deploy the release candidate for testing?',
    )
  })

  it('links each computer’s alert to that computer, even while another is shown', async () => {
    const notify = vi.fn().mockResolvedValue(true)
    const api = {
      readHerdrPane: vi.fn().mockResolvedValue({ read: { text: '' } }),
      getHerdrChat: vi.fn().mockResolvedValue({ page: { items: [] } }),
    }
    const panes = (status: string) =>
      [
        { pane_id: 'w1:p1', workspace_id: 'w1', agent_status: status },
      ] as HerdrPane[]
    const run = async (computerId: string | undefined, viewing: boolean) => {
      notify.mockClear()
      const { result, rerender } = renderHook(
        ({ status }: { status: string }) =>
          useHerdrNotificationEvents({
            desktopId: 'desktop',
            computerId,
            viewingComputer: viewing,
            desktopName: 'Mac',
            panes: panes(status),
            mutedWorkspaces: [],
            // The same pane id is open, but on the other computer.
            pathname: '/d/desktop/agents/w1%3Ap1',
            enabled: true,
            api,
            notify,
            dedupe: createNotificationDeduper(),
          }),
        { initialProps: { status: 'working' } },
      )
      act(() => result.current())
      rerender({ status: 'done' })
      act(() => result.current())
      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
      return notify.mock.calls[0][0]
    }
    expect(await run(undefined, false)).toEqual(
      expect.objectContaining({
        url: '/d/desktop/agents/w1%3Ap1?computer=this',
      }),
    )
    const remote = await run('0123456789abcdef', false)
    expect(remote.url).toBe(
      '/d/desktop/agents/w1%3Ap1?computer=0123456789abcdef',
    )
    expect(remote.tag).toContain('0123456789abcdef/w1:p1')
  })
})
