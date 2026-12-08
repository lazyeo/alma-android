// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TunnelRequestTimeoutError } from '../relay/tunnel'
import { AgentPaneScreen } from './HerdrScreens'

let paneId = 'pane-a'
let agentStatus = 'idle'
let paneBSleeping = false
let snapshotComputer: string | undefined
let hasSnapshot = true
let sleepSupported: boolean | undefined = true
let chatItems: Array<Record<string, unknown>> = [
  { id: 'm1', kind: 'assistant', text: 'Pane B transcript' },
]
let rewindPointsBody: unknown = { supported: false }
const blockedMenu = `Run this command?\n> 1. Yes, run command\n  2. Yes, always allow\n  3. No, cancel`
const remoteApi = {
  herdrComputer: '0123456789abcdef',
  herdrUploadsSupported: false,
  wakeHerdrPane: vi.fn(async () => ({ ok: true })),
  getHerdrChat: vi.fn(async () => ({
    session_id: 's1',
    page: { items: [{ id: 'r1', kind: 'assistant', text: 'Remote pane' }] },
  })),
  openJsonSocket: vi.fn(() => {
    throw new Error('Herdr on another computer has no live socket')
  }),
  readHerdrPane: vi.fn(async () => ({ read: { text: '' } })),
  getHerdrCommands: vi.fn(async () => ({ commands: [] })),
}
const api = {
  forHerdrComputer: vi.fn((id?: string) => (id ? remoteApi : api)),
  herdrUploadsSupported: true,
  wakeHerdrPane: vi.fn(async () => ({ ok: true })),
  promptHerdrAgent: vi.fn(async () => undefined),
  herdrUpload: vi.fn(async (_bytes, _mediaType, name) => ({
    path: `/desktop/uploads/${name}`,
  })),
  herdrUploadChunked: vi.fn(async (_bytes, _mediaType, name) => ({
    path: `/desktop/uploads/${name}`,
  })),
  getImage: vi.fn(async () => new Blob(['image'], { type: 'image/png' })),
  getHerdrCommands: vi.fn(async () => ({
    commands: [
      {
        name: 'review',
        description: 'Review the current changes',
        source: 'command',
      },
      {
        name: 'prompts:release',
        description: 'Prepare a release',
        source: 'prompt',
      },
    ],
  })),
  sendHerdrBlockedText: vi.fn(async () => undefined),
  sendHerdrPaneText: vi.fn(async () => undefined),
  sendHerdrPaneKeys: vi.fn(async () => undefined),
  getHerdrChat: vi.fn(async (target: string) =>
    target === 'pane-a'
      ? { error: { code: 'unsupported_agent' } }
      : {
          page: {
            items: chatItems,
            start: 0,
            end: chatItems.length,
          },
          queued: [],
        },
  ),
  openJsonSocket: vi.fn(() => ({
    opened: new Promise<void>(() => undefined),
    onClose: vi.fn(() => vi.fn()),
    close: vi.fn(),
  })),
  readHerdrPane: vi.fn(async () => ({ read: { text: '' } })),
  chooseHerdrMenuOption: vi.fn(async () => undefined),
  getHerdrRewindPoints: vi.fn(async (): Promise<unknown> => rewindPointsBody),
  getHerdrRewindPreview: vi.fn(async () => ({ changes: null })),
  rewindHerdr: vi.fn(async (): Promise<Record<string, unknown>> => ({
    ok: true,
    text: 'Fix the login bug',
    images: [],
    conversation: true,
    code: false,
  })),
}

const location = {
  pathname: '/d/desktop/agents/pane-a',
  key: 'initial',
  search: '',
}
const selectComputer = vi.fn()
vi.mock('react-router-dom', () => ({
  useParams: () => ({ desktopId: 'desktop', paneId }),
  useLocation: () => location,
}))
vi.mock('../desktops/DesktopContext', () => ({
  useConnection: () => ({ api }),
}))
vi.mock('./HerdrProvider', () => ({
  useHerdr: () => ({
    apiFor: () => undefined,
    computerFor: () => undefined,
    selectComputer,
    byDesktop: {
      desktop: {
        computerId: snapshotComputer,
        sleepSupported,
        snapshot: hasSnapshot
          ? {
              panes: [
                { pane_id: 'pane-a', agent: 'agy', agent_status: 'idle' },
                {
                  pane_id: 'pane-b',
                  agent: 'claude',
                  agent_status: agentStatus,
                  sleeping: paneBSleeping,
                  turn_title: 'Ship safer command approvals',
                },
                {
                  pane_id: 'pane-c',
                  agent: 'codex',
                  agent_status: 'idle',
                },
              ],
            }
          : undefined,
      },
    },
  }),
}))
vi.mock('../i18n', () => ({
  useT: () => (key: string) => key,
  useLanguage: () => ({ t: (key: string) => key, locale: 'en' }),
}))
vi.mock('../layout/ScopedRootHeader', () => ({
  ScopedRootHeader: ({
    title,
    actions,
  }: {
    title: React.ReactNode
    actions: unknown
  }) => (
    <header>
      <h1>{title}</h1>
      {actions as React.ReactNode}
    </header>
  ),
}))
// Counts transcript renders: typing must not render the rows again.
const markdownRenders = vi.hoisted(() => ({ count: 0 }))
// The phone layout: message actions open as the bottom sheet.
vi.mock('../layout/useLayoutMode', () => ({
  useLayoutMode: () => 'single',
}))
const share = vi.hoisted(() => ({
  shareMessageText: vi.fn(async (): Promise<'shared' | 'copied'> => 'shared'),
}))
vi.mock('../nativeBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../nativeBridge')>()),
  shareMessageText: share.shareMessageText,
}))
vi.mock('../screens/MarkdownContent', () => ({
  MarkdownContent: ({ text }: { text: string }) => {
    markdownRenders.count += 1
    return <span>{text}</span>
  },
}))
vi.mock('../terminal/TerminalView', () => ({
  TerminalView: ({ frame }: { frame?: { text?: string } }) => (
    <div data-testid="terminal">{frame?.text}</div>
  ),
}))

// Voice input is off unless a test turns it on (the web build has none).
const speech = vi.hoisted(() => ({ available: false }))
vi.mock('../speech/nativeSpeech', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../speech/nativeSpeech')>()),
  speechAvailable: () => speech.available,
}))

const storage = new Map<string, string>()

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
  fireEvent(document, new Event('visibilitychange'))
}

beforeEach(() => {
  setVisibility('visible')
  storage.clear()
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:attachment'),
    revokeObjectURL: vi.fn(),
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  })
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  agentStatus = 'idle'
  paneBSleeping = false
  snapshotComputer = undefined
  hasSnapshot = true
  sleepSupported = true
  chatItems = [{ id: 'm1', kind: 'assistant', text: 'Pane B transcript' }]
  rewindPointsBody = { supported: false }
  location.search = ''
  speech.available = false
})

describe('AgentPaneScreen computer links', () => {
  it('opens a notification link on the computer it names and selects it', async () => {
    paneId = 'pane-b'
    location.search = '?computer=0123456789abcdef'
    render(<AgentPaneScreen />)
    expect(await screen.findByText('Remote pane')).toBeTruthy()
    expect(selectComputer).toHaveBeenCalledWith('desktop', '0123456789abcdef')
    expect(api.getHerdrChat).not.toHaveBeenCalled()
    // Polled: no live socket was asked of the remote computer.
    expect(remoteApi.openJsonSocket).not.toHaveBeenCalled()
  })

  it('ignores a malformed computer in the link', async () => {
    paneId = 'pane-b'
    location.search = '?computer=../../settings'
    render(<AgentPaneScreen />)
    expect(await screen.findByText('Pane B transcript')).toBeTruthy()
    expect(selectComputer).not.toHaveBeenCalled()
  })
})

describe('AgentPaneScreen sleeping panes', () => {
  it('opens the stored transcript while waking a pane from its first snapshot once', async () => {
    paneId = 'pane-b'
    hasSnapshot = false
    paneBSleeping = true
    let resolveWake!: (result: { ok: boolean }) => void
    api.wakeHerdrPane.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveWake = resolve
        }),
    )
    const view = render(
      <StrictMode>
        <AgentPaneScreen />
      </StrictMode>,
    )
    expect(await screen.findByText('Pane B transcript')).toBeTruthy()
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()

    hasSnapshot = true
    sleepSupported = undefined
    view.rerender(
      <StrictMode>
        <AgentPaneScreen />
      </StrictMode>,
    )
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()
    sleepSupported = true
    view.rerender(
      <StrictMode>
        <AgentPaneScreen />
      </StrictMode>,
    )
    expect(screen.getByText('agents.recovery.waking')).toBeTruthy()
    expect(screen.getByText('Pane B transcript')).toBeTruthy()
    expect(api.wakeHerdrPane).toHaveBeenCalledExactlyOnceWith('pane-b')
    await act(async () => resolveWake({ ok: true }))
    expect(screen.queryByText('agents.recovery.waking')).toBeNull()
  })

  it('wakes on the linked computer only after its own snapshot arrives', async () => {
    paneId = 'pane-b'
    paneBSleeping = true
    location.search = '?computer=0123456789abcdef'
    const view = render(<AgentPaneScreen />)
    expect(await screen.findByText('Remote pane')).toBeTruthy()
    expect(remoteApi.wakeHerdrPane).not.toHaveBeenCalled()

    // The reduced remote board may arrive before its sleeping data.
    snapshotComputer = remoteApi.herdrComputer
    sleepSupported = undefined
    paneBSleeping = false
    view.rerender(<AgentPaneScreen />)
    expect(remoteApi.wakeHerdrPane).not.toHaveBeenCalled()

    paneBSleeping = true
    sleepSupported = true
    view.rerender(<AgentPaneScreen />)
    await waitFor(() =>
      expect(remoteApi.wakeHerdrPane).toHaveBeenCalledExactlyOnceWith('pane-b'),
    )
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()
  })

  it('wakes when switched to a sleeping pane and lets the user retry a failed wake', async () => {
    paneId = 'pane-c'
    paneBSleeping = true
    api.wakeHerdrPane.mockRejectedValueOnce(new Error('wake failed'))
    const view = render(<AgentPaneScreen />)
    await screen.findByText('Pane B transcript')
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()

    paneId = 'pane-b'
    view.rerender(<AgentPaneScreen />)
    expect(await screen.findByText('agents.recovery.wakeFailed')).toBeTruthy()
    expect(api.wakeHerdrPane).toHaveBeenCalledExactlyOnceWith('pane-b')
    fireEvent.click(
      screen.getByRole('button', { name: 'agents.recovery.wake' }),
    )
    await waitFor(() =>
      expect(screen.queryByText('agents.recovery.wakeFailed')).toBeNull(),
    )
    expect(api.wakeHerdrPane).toHaveBeenCalledTimes(2)
  })

  it('hides wake controls when the sleeping endpoint is unsupported', async () => {
    paneId = 'pane-b'
    paneBSleeping = true
    sleepSupported = false
    render(<AgentPaneScreen />)
    await screen.findByText('Pane B transcript')
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()
    expect(screen.queryByText('agents.recovery.sleeping')).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'agents.recovery.wake' }),
    ).toBeNull()
  })

  it('uses the server wake on send while keeping the draft available after a timeout', async () => {
    paneId = 'pane-b'
    const view = render(<AgentPaneScreen />)
    await screen.findByText('Pane B transcript')
    paneBSleeping = true
    view.rerender(<AgentPaneScreen />)
    expect(screen.getByText('agents.recovery.sleeping')).toBeTruthy()
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()

    let rejectSend!: (reason: Error) => void
    api.promptHerdrAgent.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectSend = reject
        }),
    )
    const composer = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'agents.message',
    })
    fireEvent.change(composer, { target: { value: 'keep this draft' } })
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'agents.send',
    })
    fireEvent.click(send)

    expect(screen.getByText('agents.recovery.waking')).toBeTruthy()
    expect(send.disabled).toBe(true)
    expect(api.promptHerdrAgent).toHaveBeenCalledExactlyOnceWith(
      'pane-b',
      'keep this draft',
    )
    expect(api.wakeHerdrPane).not.toHaveBeenCalled()
    expect(api.readHerdrPane).not.toHaveBeenCalled()

    await act(async () => rejectSend(new DOMException('Aborted', 'AbortError')))
    expect(screen.getByText('agents.recovery.sendTimedOut')).toBeTruthy()
    expect(composer.value).toBe('keep this draft')
    expect(send.disabled).toBe(false)
  })
})

describe('AgentPaneScreen pane navigation', () => {
  it('resets unsupported chat state and loads the next pane transcript', async () => {
    paneId = 'pane-a'
    const view = render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    paneId = 'pane-b'
    view.rerender(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )
    expect(screen.getByRole('button', { name: 'agents.chat' })).toBeTruthy()
  })

  it('renders chat rows through shared messages while keeping questions host-owned', async () => {
    paneId = 'pane-b'
    chatItems = [
      { id: 'u1', kind: 'user', text: 'Run the checks.' },
      { id: 'a1', kind: 'assistant', text: '**All good.**' },
      {
        id: 't1',
        kind: 'tool',
        tool: {
          name: 'Bash',
          input: { command: 'npm test' },
          result: 'passed',
          done: true,
        },
      },
      {
        id: 'q1',
        kind: 'tool',
        tool: {
          name: 'request_user_input',
          input: {
            questions: [{ question: 'Ship it?', options: ['Yes', 'No'] }],
          },
        },
      },
    ]

    const view = render(<AgentPaneScreen />)

    await waitFor(() => expect(screen.getByText('**All good.**')).toBeTruthy())
    expect(view.container.querySelectorAll('.message.user')).toHaveLength(1)
    // The reply's text, tool and question form one assistant turn.
    expect(view.container.querySelectorAll('.message.assistant')).toHaveLength(
      1,
    )
    expect(view.container.querySelector('.tool-card.done')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Yes' })).toBeTruthy()
    expect(view.container.querySelector('.agent-question')).toBeTruthy()
    expect(view.container.querySelector('.message-actions-button')).toBeNull()
    expect(view.container.querySelector('.version-switcher')).toBeNull()
    expect(view.container.querySelector('.usage')).toBeNull()
  })

  it('pauses working pane reads while hidden and resumes immediately when visible', async () => {
    vi.useFakeTimers()
    paneId = 'pane-b'
    agentStatus = 'working'
    api.readHerdrPane.mockResolvedValue({
      read: { text: '✻ Reading files… (42s · esc to interrupt)' },
    })

    render(<AgentPaneScreen />)
    await vi.waitFor(() => expect(api.readHerdrPane).toHaveBeenCalledTimes(1))

    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(6_000)
    expect(api.readHerdrPane).toHaveBeenCalledTimes(1)

    setVisibility('visible')
    await vi.waitFor(() => expect(api.readHerdrPane).toHaveBeenCalledTimes(2))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(api.readHerdrPane).toHaveBeenCalledTimes(3)
  })

  it('stops a working pane with escape from the chat activity bar', async () => {
    paneId = 'pane-b'
    agentStatus = 'working'
    api.readHerdrPane.mockResolvedValueOnce({
      read: { text: '✻ Reading files… (42s · esc to interrupt)' },
    })
    render(<AgentPaneScreen />)

    const stop = await screen.findByRole('button', { name: 'agents.stop' })
    fireEvent.click(stop)

    await waitFor(() =>
      expect(api.sendHerdrPaneKeys).toHaveBeenCalledWith('pane-b', ['esc']),
    )
  })

  it('does not render transcript rows again while typing', async () => {
    paneId = 'pane-b'
    chatItems = [
      { id: 'u1', kind: 'user', text: 'Run the checks.' },
      { id: 'a1', kind: 'assistant', text: 'All good.' },
    ]
    render(<AgentPaneScreen />)
    await waitFor(() => expect(screen.getByText('All good.')).toBeTruthy())
    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    const before = markdownRenders.count

    fireEvent.change(composer, { target: { value: 'h' } })
    fireEvent.change(composer, { target: { value: 'he' } })

    expect(markdownRenders.count).toBe(before)
  })

  it('keeps the chat mounted while the terminal is shown', async () => {
    paneId = 'pane-b'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )
    const before = markdownRenders.count

    fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))
    fireEvent.click(screen.getByRole('button', { name: 'agents.chat' }))

    expect(screen.getByText('Pane B transcript')).toBeTruthy()
    // Returning to chat must not mount the transcript again.
    expect(markdownRenders.count).toBe(before)
  })

  it('pins live tool output to its newest lines after a terminal round-trip', async () => {
    paneId = 'pane-b'
    chatItems = [
      {
        id: 't1',
        kind: 'tool',
        tool: {
          name: 'Bash',
          input: { command: 'npm test' },
          result: 'a\nb',
          done: false,
        },
      },
    ]
    const view = render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(view.container.querySelector('.live-tail')).toBeTruthy(),
    )
    const tail = view.container.querySelector<HTMLElement>('.live-tail')!
    Object.defineProperty(tail, 'scrollHeight', { value: 480 })

    fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))
    // A hidden tail has no box, so output that arrives meanwhile can't pin it.
    tail.scrollTop = 0
    fireEvent.click(screen.getByRole('button', { name: 'agents.chat' }))

    expect(tail.scrollTop).toBe(480)
  })

  it('renders chat and terminal as one segmented view switch', async () => {
    paneId = 'pane-b'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )
    const switcher = screen.getByRole('group', { name: 'agents.view' })
    const chat = screen.getByRole('button', { name: 'agents.chat' })
    const terminal = screen.getByRole('button', { name: 'agents.terminal' })

    expect(switcher.className).toContain('agent-view-toggle')
    expect(chat.getAttribute('aria-pressed')).toBe('true')
    expect(terminal.getAttribute('aria-pressed')).toBe('false')

    const before = { ...location, length: window.history.length }
    fireEvent.click(terminal)

    expect(chat.getAttribute('aria-pressed')).toBe('false')
    expect(terminal.getAttribute('aria-pressed')).toBe('true')
    expect(location).toEqual({
      pathname: before.pathname,
      key: before.key,
      search: before.search,
    })
    expect(window.history.length).toBe(before.length)
  })

  it('shows only the terminal segment when chat is unsupported', async () => {
    paneId = 'pane-a'
    render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    expect(screen.queryByRole('button', { name: 'agents.chat' })).toBeNull()
    expect(
      screen
        .getByRole('button', { name: 'agents.terminal' })
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('shows every blocked option in chat, highlights the cursor, and hides the card in terminal', async () => {
    paneId = 'pane-b'
    agentStatus = 'blocked'
    api.readHerdrPane.mockResolvedValueOnce({ read: { text: blockedMenu } })
    render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('Run this command?')).toBeTruthy(),
    )
    expect(screen.getByText('Ship safer command approvals')).toBeTruthy()
    const selected = screen.getByRole('button', { name: '1. Yes, run command' })
    expect(selected.className).toContain('active')
    expect(
      screen.getByRole('button', { name: '2. Yes, always allow' }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: '3. No, cancel' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))
    expect(screen.queryByText('Run this command?')).toBeNull()
  })

  it('titles the blocked card with the transcript question, keeping screen options', async () => {
    paneId = 'pane-b'
    agentStatus = 'blocked'
    chatItems = [
      { id: 'u1', kind: 'user', text: 'deploy it' },
      {
        id: 't1',
        kind: 'tool',
        tool: {
          name: 'AskUserQuestion',
          done: false,
          input: {
            questions: [
              {
                header: 'Deploy',
                question: 'Which environment should I deploy the build to?',
                options: [{ label: 'Staging' }, { label: 'Production' }],
              },
            ],
          },
        },
      },
    ]
    api.readHerdrPane.mockResolvedValueOnce({
      read: {
        text: 'Which environment should I deploy th\n❯ 1. Staging\n  2. Production',
      },
    })
    const view = render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(
        view.container.querySelector('.agent-blocked-card strong')?.textContent,
      ).toBe('Which environment should I deploy the build to?'),
    )
    const card = view.container.querySelector('.agent-blocked-card')!
    expect(card.textContent).toContain('1. Staging')
    expect(card.textContent).toContain('2. Production')
  })

  it('floats the display mode control over the terminal instead of the key row', async () => {
    paneId = 'pane-a'
    const view = render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    const mode = screen.getByRole('button', {
      name: 'agents.terminalUseGrid',
    })
    const toolbar = screen.getByRole('toolbar', {
      name: 'agents.terminalKeys',
    })

    expect(mode.closest('.agent-terminal-card')).toBeTruthy()
    expect(mode.closest('.agent-terminal-scroll')).toBeNull()
    expect(toolbar.contains(mode)).toBe(false)
    expect(mode.hasAttribute('data-sidebar-swipe-exclude')).toBe(true)
    expect(mode.querySelector('span')?.textContent).toBe(
      'agents.terminalModeFit',
    )
    expect(view.container.querySelector('.agent-terminal-mode')).toBe(mode)
  })

  it('toggles and persists the terminal key row from the start of the tool row', async () => {
    storage.set('alma.agents.composer-hidden', 'true')
    paneId = 'pane-b'
    const view = render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))

    // It takes attach's place: the first control of the shared tool row.
    const tools = view.container.querySelector(
      '.agent-composer .composer-controls',
    )
    const hide = screen.getByRole('button', { name: 'agents.hideKeys' })
    expect(tools?.firstElementChild).toBe(hide)
    expect(hide.querySelector('.lucide-keyboard-off')).toBeTruthy()
    expect(
      screen.getByRole('toolbar', { name: 'agents.terminalKeys' }),
    ).toBeTruthy()

    fireEvent.click(hide)
    expect(view.container.querySelector('.agent-composer')).toBeTruthy()
    expect(
      screen.queryByRole('toolbar', { name: 'agents.terminalKeys' }),
    ).toBeNull()
    const show = screen.getByRole('button', { name: 'agents.showKeys' })
    expect(show.querySelector('.lucide-keyboard')).toBeTruthy()
    expect(localStorage.getItem('alma.agents.keys-hidden')).toBe('true')
    expect(localStorage.getItem('alma.agents.composer-hidden')).toBe('true')
  })

  it('restores the persisted terminal key row state while keeping the composer visible', async () => {
    storage.set('alma.agents.keys-hidden', 'true')
    paneId = 'pane-a'
    const view = render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    expect(view.container.querySelector('.agent-composer')).toBeTruthy()
    expect(
      screen.queryByRole('toolbar', { name: 'agents.terminalKeys' }),
    ).toBeNull()
    expect(screen.getByRole('button', { name: 'agents.showKeys' })).toBeTruthy()
  })

  it('opens, closes, and selects slash commands without sending', async () => {
    paneId = 'pane-b'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.focus(composer)
    fireEvent.change(composer, { target: { value: '/' } })

    const list = await screen.findByRole('listbox', {
      name: 'agents.commands',
    })
    expect(list).toBeTruthy()
    expect(api.getHerdrCommands).toHaveBeenCalledWith('claude', 'pane-b')
    expect(screen.getByText('/review')).toBeTruthy()
    expect(screen.getByText('<model>')).toBeTruthy()

    fireEvent.change(composer, { target: { value: '/rev' } })
    expect(screen.getByText('/review')).toBeTruthy()
    expect(screen.queryByText('/prompts:release')).toBeNull()

    fireEvent.keyDown(composer, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.change(composer, { target: { value: '/' } })
    const option = await screen.findByRole('option', { name: /\/review/ })
    fireEvent.mouseDown(option)

    expect((composer as HTMLTextAreaElement).value).toBe('/review ')
    expect(document.activeElement).toBe(composer)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(api.promptHerdrAgent).not.toHaveBeenCalled()

    fireEvent.change(composer, { target: { value: '/' } })
    await screen.findByRole('listbox')
    expect(api.getHerdrCommands).toHaveBeenCalledTimes(1)
  })

  it('shows built-in commands when the desktop returns none', async () => {
    paneId = 'pane-b'
    api.getHerdrCommands.mockResolvedValueOnce({ commands: [] })
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.focus(composer)
    fireEvent.change(composer, { target: { value: '/mod' } })

    expect(await screen.findByText('/model')).toBeTruthy()
    expect(
      screen.getAllByText('agents.commandSource.builtin').length,
    ).toBeGreaterThan(0)
  })

  it('shows built-in commands when the desktop command request fails', async () => {
    paneId = 'pane-b'
    api.getHerdrCommands.mockRejectedValueOnce(new Error('404'))
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.focus(composer)
    fireEvent.change(composer, { target: { value: '/mod' } })

    expect(await screen.findByText('/model')).toBeTruthy()
    expect(screen.queryByText('agents.commandsEmpty')).toBeNull()
  })

  it('closes slash commands on space and blur', async () => {
    paneId = 'pane-b'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.focus(composer)
    fireEvent.change(composer, { target: { value: '/' } })
    await screen.findByRole('listbox')
    fireEvent.change(composer, { target: { value: '/review ' } })
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.change(composer, { target: { value: '/' } })
    await screen.findByRole('listbox')
    fireEvent.blur(composer)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('keeps Herdr input focused until Send is clicked', async () => {
    paneId = 'pane-c'
    render(<AgentPaneScreen />)
    await screen.findByText('Pane B transcript')

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    composer.focus()
    fireEvent.change(composer, { target: { value: 'hello' } })
    const button = screen.getByRole('button', { name: 'agents.send' })
    expect(fireEvent.mouseDown(button, { button: 0 })).toBe(false)
    expect(document.activeElement).toBe(composer)
    expect(api.promptHerdrAgent).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(document.activeElement).not.toBe(composer)
    await waitFor(() => expect(api.promptHerdrAgent).toHaveBeenCalledTimes(1))
  })

  it('keeps the Herdr draft focused while an IME candidate is active', async () => {
    paneId = 'pane-c'
    render(<AgentPaneScreen />)
    await screen.findByText('Pane B transcript')

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    composer.focus()
    fireEvent.compositionStart(composer)
    fireEvent.change(composer, { target: { value: 'ni' } })
    const button = screen.getByRole('button', { name: 'agents.send' })
    fireEvent.click(button)
    expect(document.activeElement).toBe(composer)
    expect(api.promptHerdrAgent).not.toHaveBeenCalled()

    fireEvent.change(composer, { target: { value: '你' } })
    fireEvent.compositionEnd(composer, { data: '你' })
    fireEvent.click(button)
    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith('pane-c', '你'),
    )
  })

  it('blocks chat send while a cursor menu is open and keeps the draft', async () => {
    paneId = 'pane-c'
    api.readHerdrPane.mockResolvedValueOnce({
      read: {
        text: 'Choose a model\n  gpt-5.4\n› gpt-5.3-codex\n  gpt-5.2\nenter select · esc close',
      },
    })
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.change(composer, { target: { value: 'hello menu' } })
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))

    expect(
      await screen.findByRole('dialog', { name: 'agents.menuOpenTitle' }),
    ).toBeTruthy()
    expect(api.promptHerdrAgent).not.toHaveBeenCalled()
    expect((composer as HTMLTextAreaElement).value).toBe('hello menu')
  })

  it('closes an open cursor menu before sending the original draft', async () => {
    paneId = 'pane-c'
    api.readHerdrPane
      .mockResolvedValueOnce({
        read: {
          text: 'Choose a model\n  gpt-5.4\n› gpt-5.3-codex\n  gpt-5.2\nenter select · esc close',
        },
      })
      .mockResolvedValueOnce({ read: { text: '» Ask Codex to do anything' } })
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.change(composer, { target: { value: 'send after close' } })
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'agents.menuCloseAndSend' }),
    )

    await waitFor(() =>
      expect(api.sendHerdrPaneKeys).toHaveBeenCalledWith('pane-c', ['esc']),
    )
    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith(
        'pane-c',
        'send after close',
      ),
    )
  })

  it('falls through to send when the best-effort pane read fails', async () => {
    paneId = 'pane-c'
    api.readHerdrPane.mockRejectedValueOnce(new Error('read failed'))
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.change(composer, { target: { value: 'send anyway' } })
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))

    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith(
        'pane-c',
        'send anyway',
      ),
    )
  })

  it('switches to the terminal after sending an interactive built-in command', async () => {
    paneId = 'pane-c'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.change(composer, { target: { value: '/model' } })
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))

    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith('pane-c', '/model'),
    )
    expect(
      screen
        .getByRole('button', { name: 'agents.terminal' })
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('keeps chat open after sending a non-interactive built-in command', async () => {
    paneId = 'pane-c'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.change(composer, { target: { value: '/compact' } })
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))

    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith('pane-c', '/compact'),
    )
    expect(
      screen
        .getByRole('button', { name: 'agents.chat' })
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('sends chat drafts as prompts and terminal drafts as text followed by Enter', async () => {
    paneId = 'pane-b'
    const view = render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const chatComposer = screen.getByRole('textbox', {
      name: 'agents.message',
    })
    fireEvent.change(chatComposer, { target: { value: 'chat prompt' } })
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))
    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith(
        'pane-b',
        'chat prompt',
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))
    const terminalComposer = screen.getByRole('textbox', {
      name: 'agents.terminalText',
    })
    const enter = screen.getByRole('button', { name: 'agents.enter' })
    expect(view.container.querySelector('.agent-composer-mode')).toBeNull()
    expect(enter.querySelector('.lucide-corner-down-left')).toBeTruthy()

    fireEvent.change(terminalComposer, { target: { value: 'ls -la' } })
    fireEvent.click(enter)
    await waitFor(() =>
      expect(api.sendHerdrPaneText).toHaveBeenCalledWith('pane-b', 'ls -la'),
    )
    expect(api.sendHerdrPaneKeys).toHaveBeenCalledWith('pane-b', ['enter'])
  })

  it('uploads pending chat files at send and preserves the draft on failure', async () => {
    paneId = 'pane-b'
    const view = render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )

    const files = view.container.querySelector(
      'input[type="file"]:not([accept])',
    ) as HTMLInputElement
    const attachment = new File(['hello'], 'hello world.txt', {
      type: 'text/plain',
    })
    Object.defineProperty(files, 'files', {
      configurable: true,
      value: [attachment],
    })
    fireEvent.change(files)
    await waitFor(() =>
      expect(screen.getByText('hello world.txt')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', { name: 'agents.message' })
    fireEvent.change(composer, { target: { value: 'review it' } })
    api.herdrUpload.mockRejectedValueOnce(new Error('upload failed'))
    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))

    await waitFor(() => expect(screen.getByText('upload failed')).toBeTruthy())
    expect((composer as HTMLTextAreaElement).value).toBe('review it')
    expect(screen.getByText('hello world.txt')).toBeTruthy()
    expect(api.promptHerdrAgent).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'agents.send' }))
    await waitFor(() =>
      expect(api.promptHerdrAgent).toHaveBeenCalledWith(
        'pane-b',
        '"/desktop/uploads/hello world.txt" review it',
      ),
    )
    expect((composer as HTMLTextAreaElement).value).toBe('')
    expect(screen.queryByText('hello world.txt')).toBeNull()
  })

  it('shows attachments only for supported chat panes', async () => {
    paneId = 'pane-b'
    const view = render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('Pane B transcript')).toBeTruthy(),
    )
    expect(
      screen.getByRole('button', { name: 'composer.attachments.add' }),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))
    expect(
      screen.queryByRole('button', { name: 'composer.attachments.add' }),
    ).toBeNull()

    paneId = 'pane-a'
    view.rerender(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    expect(
      screen.queryByRole('button', { name: 'composer.attachments.add' }),
    ).toBeNull()
  })

  describe('with voice input', () => {
    const dictate = () =>
      screen.queryByRole('button', { name: 'composer.dictate' })
    const sendButton = () =>
      screen.queryByRole('button', { name: 'agents.send' })
    const openChat = async () => {
      speech.available = true
      paneId = 'pane-b'
      const view = render(<AgentPaneScreen />)
      await waitFor(() =>
        expect(screen.getByText('Pane B transcript')).toBeTruthy(),
      )
      return view
    }

    it('rests chat on the mic while there is nothing to send', async () => {
      await openChat()
      expect(dictate()).not.toBeNull()
      expect(sendButton()).toBeNull()
    })

    it('brings Send back for a draft', async () => {
      await openChat()
      fireEvent.change(
        screen.getByRole('textbox', { name: 'agents.message' }),
        { target: { value: 'review it' } },
      )
      expect(sendButton()).not.toBeNull()
      expect(dictate()).toBeNull()
    })

    it('brings Send back for an attachment alone', async () => {
      const view = await openChat()
      const files = view.container.querySelector(
        'input[type="file"]:not([accept])',
      ) as HTMLInputElement
      Object.defineProperty(files, 'files', {
        configurable: true,
        value: [new File(['hello'], 'hello.txt', { type: 'text/plain' })],
      })
      fireEvent.change(files)
      await waitFor(() => expect(screen.getByText('hello.txt')).toBeTruthy())
      expect(sendButton()).not.toBeNull()
      expect(dictate()).toBeNull()
    })

    it('keeps Enter in the terminal, with no mic', async () => {
      await openChat()
      fireEvent.click(screen.getByRole('button', { name: 'agents.terminal' }))
      expect(screen.getByRole('button', { name: 'agents.enter' })).toBeTruthy()
      expect(dictate()).toBeNull()
    })
  })

  it('forwards Backspace from an empty terminal composer', async () => {
    paneId = 'pane-a'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', {
      name: 'agents.terminalText',
    })
    const event = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    composer.dispatchEvent(event)

    await waitFor(() =>
      expect(api.sendHerdrPaneKeys).toHaveBeenCalledWith('pane-a', [
        'backspace',
      ]),
    )
    expect(event.defaultPrevented).toBe(true)
  })

  it('lets Backspace edit a non-empty terminal composer', async () => {
    paneId = 'pane-a'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )

    const composer = screen.getByRole('textbox', {
      name: 'agents.terminalText',
    })
    fireEvent.change(composer, { target: { value: 'ls' } })
    const event = new KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      cancelable: true,
    })
    composer.dispatchEvent(event)

    expect(api.sendHerdrPaneKeys).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('puts Backspace before Tab in the terminal key row', async () => {
    paneId = 'pane-a'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )

    const labels = Array.from(
      screen
        .getByRole('toolbar', { name: 'agents.terminalKeys' })
        .querySelectorAll('button'),
      (button) => button.getAttribute('aria-label'),
    )
    expect(labels).toEqual([
      'agents.terminalKeyEscape',
      'agents.terminalKeyInterrupt',
      'agents.terminalKeyEnter',
      'agents.terminalKeyBackspace',
      'agents.terminalKeyTab',
      'agents.terminalKeyBacktab',
      'agents.terminalKeyUp',
      'agents.terminalKeyDown',
      'agents.terminalKeyLeft',
      'agents.terminalKeyRight',
    ])
  })

  it('sends a bare Enter from an empty terminal composer', async () => {
    paneId = 'pane-a'
    render(<AgentPaneScreen />)
    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )

    const enter = screen.getByRole('button', { name: 'agents.enter' })
    expect(enter.hasAttribute('disabled')).toBe(false)
    fireEvent.click(enter)

    await waitFor(() =>
      expect(api.sendHerdrPaneKeys).toHaveBeenCalledWith('pane-a', ['enter']),
    )
    expect(api.sendHerdrPaneText).not.toHaveBeenCalled()
  })

  it('requests recent ANSI history for the current display mode', async () => {
    paneId = 'pane-a'
    api.readHerdrPane.mockResolvedValueOnce({
      read: { text: 'earlier output\nvisible output' },
    })
    render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'agents.loadEarlierOutput' }),
    )

    await waitFor(() =>
      expect(api.readHerdrPane).toHaveBeenCalledWith('pane-a', 'ansi', {
        source: 'recent_unwrapped',
        lines: 2000,
      }),
    )
  })

  it('shows the empty-history hint when the agent only redraws the visible screen', async () => {
    paneId = 'pane-a'
    api.readHerdrPane.mockResolvedValueOnce({ read: { text: '' } })
    render(<AgentPaneScreen />)

    await waitFor(() =>
      expect(screen.getByText('agents.chatUnsupported')).toBeTruthy(),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'agents.loadEarlierOutput' }),
    )

    await waitFor(() =>
      expect(screen.getByText('agents.noEarlierOutput')).toBeTruthy(),
    )
  })
})

describe('AgentPaneScreen message actions', () => {
  const userChat = () => {
    paneId = 'pane-b'
    chatItems = [
      { id: 'u1', kind: 'user', text: 'Fix the login bug' },
      { id: 'a1', kind: 'assistant', text: 'Fixed it' },
    ]
    rewindPointsBody = {
      supported: true,
      conversation: true,
      code: false,
      agent: 'claude',
      points: [
        {
          id: 'u1',
          text: 'Fix the login bug',
          time: '2026-01-02T03:04:05Z',
          code: false,
          modes: ['conversation'],
        },
      ],
    }
  }
  // A keyboard-style context menu (0, 0) opens the actions without a lift.
  const longPress = async (text: string) => {
    const message = (await screen.findByText(text)).closest('article')
    if (!message) throw new Error(`no message for ${text}`)
    fireEvent.contextMenu(message, { clientX: 0, clientY: 0 })
  }
  const rewindEntry = () =>
    screen.findByRole('button', { name: 'agents.rewind.action' })
  const rewindEntryReady = async () => {
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'agents.rewind.action' })
          .getAttribute('aria-busy'),
      ).toBeNull(),
    )
    return screen.getByRole('button', { name: 'agents.rewind.action' })
  }
  const composer = () =>
    screen.getByRole('textbox', {
      name: 'agents.message',
    }) as HTMLTextAreaElement

  it('offers rewind on a user message the desktop can rewind', async () => {
    userChat()
    render(<AgentPaneScreen />)

    await longPress('Fix the login bug')

    expect(await rewindEntry()).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'message.actions.copy' }),
    ).toBeTruthy()
    expect(await rewindEntryReady()).toBeTruthy()
    expect(api.getHerdrRewindPoints).toHaveBeenCalledWith('pane-b')
  })

  const actionNames = () =>
    screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent)
      .filter(
        (name): name is string =>
          Boolean(name) &&
          (name!.startsWith('message.actions.') ||
            name === 'agents.rewind.action'),
      )

  it('orders the actions like a thread: answer, then the text', async () => {
    userChat()
    render(<AgentPaneScreen />)

    await longPress('Fix the login bug')
    await rewindEntryReady()

    expect(actionNames()).toEqual([
      'message.actions.quote',
      'agents.rewind.action',
      'message.actions.copy',
      'message.actions.select',
      'message.actions.share',
    ])
  })

  it('shares the message text, and says so when it was copied instead', async () => {
    userChat()
    share.shareMessageText.mockResolvedValueOnce('copied')
    render(<AgentPaneScreen />)

    await longPress('Fixed it')
    fireEvent.click(
      await screen.findByRole('button', { name: 'message.actions.share' }),
    )

    expect(share.shareMessageText).toHaveBeenCalledWith('Fixed it')
    expect(
      await screen.findByText('message.actions.copiedInsteadOfShared'),
    ).toBeTruthy()
  })

  it('never offers rewind on an agent reply', async () => {
    userChat()
    render(<AgentPaneScreen />)

    await longPress('Fixed it')

    expect(
      await screen.findByRole('button', { name: 'message.actions.copy' }),
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'agents.rewind.action' }),
    ).toBeNull()
    expect(api.getHerdrRewindPoints).not.toHaveBeenCalled()
  })

  it('hides rewind without an error when the desktop lacks it', async () => {
    userChat()
    rewindPointsBody = { supported: false, reason: 'unsupported_endpoint' }
    render(<AgentPaneScreen />)

    await longPress('Fix the login bug')

    await waitFor(() => expect(api.getHerdrRewindPoints).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'agents.rewind.action' }),
      ).toBeNull(),
    )
    expect(
      screen.getByRole('button', { name: 'message.actions.copy' }),
    ).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('puts the rewound message into an empty draft and reloads the chat', async () => {
    userChat()
    render(<AgentPaneScreen />)
    await waitFor(() => expect(api.getHerdrChat).toHaveBeenCalledTimes(1))

    await longPress('Fix the login bug')
    fireEvent.click(await rewindEntryReady())
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'agents.rewind.sheet.confirm',
      }),
    )

    await waitFor(() => expect(composer().value).toBe('Fix the login bug'))
    expect(api.rewindHerdr).toHaveBeenCalledTimes(1)
    expect(api.rewindHerdr).toHaveBeenCalledWith('pane-b', 'u1', 'conversation')
    expect(screen.getByText('agents.rewind.done')).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'agents.rewind.putBack' }),
    ).toBeNull()
    await waitFor(() => expect(api.getHerdrChat).toHaveBeenCalledTimes(2))
  })

  it('keeps a draft written meanwhile and offers the text instead', async () => {
    userChat()
    render(<AgentPaneScreen />)
    await longPress('Fix the login bug')
    fireEvent.change(composer(), { target: { value: 'My own draft' } })
    fireEvent.click(await rewindEntryReady())
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'agents.rewind.sheet.confirm',
      }),
    )

    const putBack = await screen.findByRole('button', {
      name: 'agents.rewind.putBack',
    })
    expect(composer().value).toBe('My own draft')

    fireEvent.click(putBack)
    expect(composer().value).toBe('My own draft\n\nFix the login bug')
  })

  const confirmRewind = async () => {
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'agents.rewind.sheet.confirm',
      }),
    )
  }

  it('leaves the draft alone after a code-only rewind', async () => {
    userChat()
    api.rewindHerdr.mockResolvedValueOnce({
      ok: true,
      text: 'Fix the login bug',
      images: ['shot.png'],
      conversation: false,
      code: true,
    })
    render(<AgentPaneScreen />)
    await longPress('Fix the login bug')
    fireEvent.click(await rewindEntryReady())
    await confirmRewind()

    expect(await screen.findByText('agents.rewind.done')).toBeTruthy()
    expect(composer().value).toBe('')
    expect(
      screen.queryByRole('button', { name: 'agents.rewind.putBack' }),
    ).toBeNull()
  })

  it('reports a lost rewind as done once its point is gone', async () => {
    userChat()
    api.rewindHerdr.mockRejectedValueOnce(new TunnelRequestTimeoutError(120))
    render(<AgentPaneScreen />)
    await longPress('Fix the login bug')
    fireEvent.click(await rewindEntryReady())
    // The second read, after the lost answer, no longer lists the message.
    rewindPointsBody = {
      supported: true,
      conversation: true,
      code: false,
      points: [],
    }
    await confirmRewind()

    await waitFor(() => expect(composer().value).toBe('Fix the login bug'))
    expect(screen.getByText('agents.rewind.done')).toBeTruthy()
    expect(api.getHerdrRewindPoints).toHaveBeenCalledTimes(2)
    expect(api.rewindHerdr).toHaveBeenCalledTimes(1)
  })

  it('keeps a lost rewind unknown while its point is still listed', async () => {
    userChat()
    api.rewindHerdr.mockRejectedValueOnce(new TunnelRequestTimeoutError(120))
    render(<AgentPaneScreen />)
    await longPress('Fix the login bug')
    fireEvent.click(await rewindEntryReady())
    await confirmRewind()

    expect(
      await screen.findByText('agents.rewind.error.outcomeUnknown'),
    ).toBeTruthy()
    expect(api.getHerdrRewindPoints).toHaveBeenCalledTimes(2)
    expect(composer().value).toBe('')
    // Only the user, after looking at the chat, may try again.
    expect(
      (
        screen.getByRole('button', {
          name: 'agents.rewind.sheet.confirm',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true)
  })

  it('puts the text back on a screen reopened during the rewind', async () => {
    userChat()
    let answer: (value: Record<string, unknown>) => void = () => undefined
    api.rewindHerdr.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const first = render(<AgentPaneScreen />)
    await longPress('Fix the login bug')
    fireEvent.click(await rewindEntryReady())
    await confirmRewind()
    first.unmount()

    render(<AgentPaneScreen />)
    await waitFor(() => expect(composer()).toBeTruthy())
    await act(async () =>
      answer({
        ok: true,
        text: 'Fix the login bug',
        images: [],
        conversation: true,
        code: false,
      }),
    )

    await waitFor(() => expect(composer().value).toBe('Fix the login bug'))
    expect(screen.getByText('agents.rewind.done')).toBeTruthy()
  })

  it('reads points again after the session changes', async () => {
    userChat()
    render(<AgentPaneScreen />)
    await longPress('Fix the login bug')
    await rewindEntryReady()
    expect(api.getHerdrRewindPoints).toHaveBeenCalledTimes(1)

    const closeActions = async () => {
      fireEvent.keyDown(window, { key: 'Escape' })
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'message.actions.copy' }),
        ).toBeNull(),
      )
    }
    await closeActions()
    await longPress('Fix the login bug')
    await rewindEntryReady()
    // Same session and newest item: the cached points answer.
    expect(api.getHerdrRewindPoints).toHaveBeenCalledTimes(1)
    await closeActions()

    await waitFor(() => expect(api.openJsonSocket).toHaveBeenCalled())
    const onMessage = (
      api.openJsonSocket.mock.calls.at(-1) as unknown as [
        string,
        (event: Record<string, unknown>) => void,
      ]
    )[1]
    act(() => onMessage({ type: 'session_changed' }))
    await waitFor(() => expect(api.getHerdrChat).toHaveBeenCalledTimes(2))

    await longPress('Fix the login bug')
    await rewindEntryReady()
    expect(api.getHerdrRewindPoints).toHaveBeenCalledTimes(2)
  })
})
