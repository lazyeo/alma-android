import {
  Copy,
  CornerDownLeft,
  Grid3X3,
  Keyboard,
  KeyboardOff,
  MessageCircle,
  Quote,
  Send,
  SquareTerminal,
  TextSelection,
  Undo2,
  WrapText,
} from 'lucide-react'
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { THIS_HERDR_COMPUTER } from '../desktopRoutes'
import { herdrComputerIdPattern } from './computers'
import { BottomSheet } from '../components/BottomSheet'
import { SelectableTextView } from '../components/SelectableTextView'
import { Snackbar } from '../components/Snackbar'
import { useLongPress } from '../components/useLongPress'
import { copyText } from '../clipboard'
import { haptic } from '../haptics'
import {
  ComposerAttachments,
  ComposerAttachmentTray,
} from '../components/ComposerAttachments'
import { ScopedRootHeader } from '../layout/ScopedRootHeader'
import { useConnection } from '../desktops/DesktopContext'
import { useT } from '../i18n'
import {
  MessageActionSheet,
  MessageView,
  type MessageAction,
  type MessageActionPoint,
} from '../messages'
import { MarkdownContent } from '../screens/MarkdownContent'
import { ImageGalleryProvider } from '../screens/ImageGallery'
import { RelayImage } from '../screens/RelayImage'
import { messageText } from '../screens/messageParts'
import { insertQuote, quotableMessageText } from '../screens/references'
import { messageShareAction } from '../screens/threadMessageActions'
import { shareMessageText } from '../nativeBridge'
import { downscaleImage } from '../screens/imageProcessing'
import {
  isPendingAttachment,
  type ComposerAttachment,
} from '../screens/attachmentUpload'
import {
  HERDR_KEY_MAP,
  loadKeysHidden,
  loadSnapshotDisplayMode,
  mergeTerminalHistory,
  saveKeysHidden,
  saveSnapshotDisplayMode,
  type SnapshotDisplayMode,
  type TerminalKey,
} from '../terminal/terminal'
import { useHerdr } from './HerdrProvider'
import { dictationInsertion } from '../speech/insertText'
import { useVoiceInput } from '../speech/VoiceInput'
import { ComposerSendAction } from '../components/ComposerSendAction'
import { createChatResync } from './chatResync'
import { AgentMark } from './AgentMark'
import {
  mergeChatItems,
  paneDisplayTitle,
  paneTurnTitle,
  parseBlockedPrompt,
  type HerdrPane,
} from './model'
import {
  parseAnsi,
  stripAnsi,
  TERMINAL_COLORS,
  toolView,
  type AnsiStyle,
  type AgentQuestion,
} from './transcript'
import {
  toMessageRows,
  type HerdrChatItem,
  type HerdrMessageRow,
} from './toMessageParts'
import { pendingAgentQuestion } from './lastAssistantText'
import { nextTerminalScrollTop } from '../terminal/terminalScroll'
import { agentStatusLine } from './statusLine'
import { HerdrWorkingBar } from './HerdrWorkingBar'
import { HerdrSubagentPill, HerdrSubagentsSheet } from './HerdrSubagents'
import { listSubagents, runningCount } from './subagents'
import { usePageVisible } from './usePageVisible'
import { HerdrUploadUnsupportedError, type AlmaApi } from '../relay/almaApi'
import {
  commandInsertion,
  filterHerdrCommands,
  mergeHerdrCommands,
  normalizeHerdrCommands,
  type HerdrCommand,
} from './commands'
import { BUILTIN_HERDR_COMMANDS } from './builtinCommands'
import { detectOpenMenu } from './menuGuard'
import { HerdrRewindSheet } from './HerdrRewindSheet'
import {
  parseRewindPoints,
  parseRewindPreview,
  parseRewindResult,
  rewindCacheKey,
  rewindErrorKey,
  type RewindFailure,
  type RewindMode,
  type RewindPoint,
  type RewindPoints,
  type RewindResult,
} from './rewind'
import {
  buildHerdrPrompt,
  HERDR_CHUNK_BYTES,
  HERDR_MAX_UPLOAD_BYTES,
  planHerdrUpload,
} from './attachments'

const TerminalView = lazy(() =>
  import('../terminal/TerminalView').then((module) => ({
    default: module.TerminalView,
  })),
)

type ChatItem = HerdrChatItem
type ChatPage = { items?: ChatItem[]; start?: number; end?: number }
type ChatResponse = {
  session_id?: string
  page?: ChatPage
  queued?: Array<{ id: string; text: string }>
  error?: { code?: string; message?: string }
}

/** `?computer=` of a pane link: an id, undefined (this desktop) or none. */
function herdrComputerFromSearch(search: string | undefined) {
  const value = new URLSearchParams(search ?? '').get('computer')
  if (value === null) return null
  if (value === THIS_HERDR_COMPUTER) return undefined
  return herdrComputerIdPattern.test(value) ? value : null
}

const statusClass = (
  status: string,
): 'blocked' | 'working' | 'done' | 'idle' | 'unknown' =>
  status === 'blocked' ||
  status === 'working' ||
  status === 'done' ||
  status === 'idle'
    ? status
    : 'unknown'

/**
 * Rewinds in flight, by computer and pane. Module scope so leaving the chat
 * mid-rewind and coming back still blocks a second one; the desktop merges
 * concurrent rewinds of a pane too, this keeps the menu from offering it.
 * Each settles with the result, or `undefined` on failure, so a screen
 * reopened meanwhile can still put the rewound text back.
 */
const runningRewinds = new Map<string, Promise<RewindResult | undefined>>()

type RewindPointsState = { key: string } & (
  | { status: 'loading' }
  | { status: 'ready'; points: RewindPoints }
  | { status: 'failed' }
)

type MessageCapabilities = ComponentProps<typeof MessageView>['capabilities']

/**
 * One chat message; its own component because hooks can't run in a map.
 * Memoized with stable props only: the agent screen re-renders on every
 * keystroke and sheet toggle, and rendering a long transcript again each
 * time stalled the main thread for hundreds of ms on mid-range phones.
 */
const HerdrChatMessage = memo(function HerdrChatMessage({
  row,
  onActions,
  capabilities,
  onAnswer,
}: {
  row: HerdrMessageRow
  onActions(row: HerdrMessageRow, point: MessageActionPoint): void
  capabilities: MessageCapabilities
  /** Set only on the newest unanswered question while input is free. */
  onAnswer?: (label: string) => void
}) {
  const press = useLongPress((point) => onActions(row, point), {
    preview: true,
  })
  // Long-press only: Herdr rows have no visible "…" button.
  return (
    <MessageView
      row={row}
      capabilities={capabilities}
      longPressProps={press}
      below={
        row.questions ? (
          <AgentQuestions questions={row.questions} onAnswer={onAnswer} />
        ) : undefined
      }
    />
  )
})

export { AgentsScreen } from './AgentsScreen'

export function AgentPaneScreen() {
  const { desktopId = '', paneId = '' } = useParams()
  const decodedDesktopId = decodeURIComponent(desktopId)
  const decodedPaneId = decodeURIComponent(paneId)
  const connection = useConnection()
  const { byDesktop, apiFor, computerFor, selectComputer } = useHerdr()
  // A link from a notification names its computer; it wins over the current
  // choice (pane ids repeat across computers) and becomes the choice.
  const pinnedComputer = herdrComputerFromSearch(useLocation().search)
  useEffect(() => {
    if (
      pinnedComputer !== null &&
      computerFor(decodedDesktopId) !== pinnedComputer
    )
      selectComputer(decodedDesktopId, pinnedComputer)
    // Only when the link changes; later choices on the page stay the user's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decodedDesktopId, pinnedComputer])
  // Herdr may be on another computer the desktop reaches; that API has the
  // computer's prefix and no live sockets, so this screen polls instead.
  const api =
    pinnedComputer !== null
      ? connection.api.forHerdrComputer(pinnedComputer)
      : (apiFor(decodedDesktopId) ?? connection.api)
  // A pinned link can switch the API before its computer's snapshot arrives.
  // Pane IDs alone are not enough to match that snapshot to the new route.
  const desktop = byDesktop[decodedDesktopId]
  const matchingDesktop =
    desktop?.computerId === api.herdrComputer ? desktop : undefined
  const pane = matchingDesktop?.snapshot?.panes?.find(
    (item) => item.pane_id === decodedPaneId,
  )
  return (
    <AgentPaneContent
      key={JSON.stringify([decodedDesktopId, api.herdrComputer, decodedPaneId])}
      api={api}
      decodedPaneId={decodedPaneId}
      pane={pane}
      sleepSupported={matchingDesktop?.sleepSupported}
    />
  )
}

function AgentPaneContent({
  api,
  decodedPaneId,
  pane,
  sleepSupported,
}: {
  api: AlmaApi
  decodedPaneId: string
  pane?: HerdrPane
  sleepSupported?: boolean
}) {
  const t = useT()
  const pageVisible = usePageVisible()
  const remote = api.herdrComputer !== undefined
  const [view, setView] = useState<'chat' | 'terminal'>('chat')
  const [terminalDisplayMode, setTerminalDisplayMode] =
    useState<SnapshotDisplayMode>(loadSnapshotDisplayMode)
  const [items, setItems] = useState<ChatItem[]>([])
  const [queued, setQueued] = useState<Array<{ id: string; text: string }>>([])
  const [start, setStart] = useState(-1)
  const endRef = useRef(0)
  const sessionRef = useRef<string>()
  const [chatReady, setChatReady] = useState(false)
  const [chatUnsupported, setChatUnsupported] = useState(false)
  const [terminal, setTerminal] = useState('')
  const [workingStatus, setWorkingStatus] = useState<{
    text: string
    startedAt?: number
  }>({ text: '' })
  const workingPollState = useRef<{
    working: boolean
    stoppedAt?: number
    statusLive: boolean
  }>({ working: false, statusLive: false })
  const paneWorking = pane?.agent_status === 'working'
  if (paneWorking) workingPollState.current.stoppedAt = undefined
  else if (workingPollState.current.working)
    workingPollState.current.stoppedAt = Date.now()
  workingPollState.current.working = paneWorking
  const [terminalHistory, setTerminalHistory] = useState('')
  const [terminalHistoryEmpty, setTerminalHistoryEmpty] = useState(false)
  const [loadingTerminalHistory, setLoadingTerminalHistory] = useState(false)
  const [terminalSize, setTerminalSize] = useState({ cols: 80, rows: 24 })
  const [draft, setDraft] = useState('')
  // A rewind answers long after the sheet's render; read the draft as it is then.
  const draftRef = useRef(draft)
  draftRef.current = draft
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const commandCache = useRef(new Map<string, HerdrCommand[]>())
  const [commands, setCommands] = useState<HerdrCommand[]>([])
  const [commandsLoading, setCommandsLoading] = useState(false)
  const [composerFocused, setComposerFocused] = useState(false)
  const [commandsDismissed, setCommandsDismissed] = useState(false)
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([])
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const [keysHidden, setKeysHidden] = useState(loadKeysHidden)
  const [composing, setComposing] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendingWake, setSendingWake] = useState(false)
  const [openingWake, setOpeningWake] = useState<'waking' | 'failed' | 'done'>()
  const observedOnOpen = useRef(false)
  const paneKnown = pane !== undefined
  const paneSleeping = pane?.sleeping === true
  const wakingOnOpen = openingWake === 'waking'
  const inputBusy = sending || wakingOnOpen
  const wake = useCallback(async () => {
    setOpeningWake('waking')
    try {
      await api.wakeHerdrPane(decodedPaneId)
      setOpeningWake('done')
    } catch {
      setOpeningWake('failed')
    }
  }, [api, decodedPaneId])

  useEffect(() => {
    if (observedOnOpen.current || !paneKnown) return
    // The remote board can arrive before the separate sleeping feed.
    if (sleepSupported === undefined && (remote || paneSleeping)) return
    if (paneSleeping && sending) return
    // Use the first matching snapshot, including when it arrives after chat.
    // Once observed, later sleeps should not immediately wake themselves.
    observedOnOpen.current = true
    if (paneSleeping && sleepSupported) void wake()
  }, [paneKnown, paneSleeping, remote, sending, sleepSupported, wake])

  useEffect(() => {
    if (paneKnown && !paneSleeping && !wakingOnOpen && openingWake)
      setOpeningWake(undefined)
  }, [openingWake, paneKnown, paneSleeping, wakingOnOpen])
  const [error, setError] = useState('')
  const [pendingMenuSend, setPendingMenuSend] = useState<string | null>(null)
  const [subagentSheetOpen, setSubagentSheetOpen] = useState(false)
  const [actionRow, setActionRow] = useState<HerdrMessageRow>()
  // Where the row was pressed; the split layout anchors a menu there.
  const [actionPoint, setActionPoint] = useState<MessageActionPoint>()
  const [selectableRow, setSelectableRow] = useState<HerdrMessageRow>()
  const pendingCaretRef = useRef<number>()
  const [rewindPoints, setRewindPoints] = useState<RewindPointsState>()
  const rewindPointsRef = useRef(rewindPoints)
  rewindPointsRef.current = rewindPoints
  // Set when the desktop says rewind can't work here; points may still list it.
  const [rewindHidden, setRewindHidden] = useState(false)
  const [rewindTarget, setRewindTarget] = useState<{
    point: RewindPoint
    agent?: string
  }>()
  const rewindLockKey = JSON.stringify([api.herdrComputer ?? '', decodedPaneId])
  const [rewindRunning, setRewindRunning] = useState(() =>
    runningRewinds.has(rewindLockKey),
  )
  const [notice, setNotice] = useState<{
    key: number
    message: string
    actionLabel?: string
    onAction?: () => void
  }>()
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const toggleTerminalDisplayMode = () => {
    setTerminalHistory('')
    setTerminalHistoryEmpty(false)
    setTerminalDisplayMode((current) => {
      const next = current === 'reflow' ? 'grid' : 'reflow'
      saveSnapshotDisplayMode(next)
      return next
    })
  }

  const loadChat = useCallback(
    async (before = -1, prepend = false) => {
      const response = (await api.getHerdrChat(
        decodedPaneId,
        before,
        60,
      )) as ChatResponse
      if (response.error) {
        if (
          response.error.code === 'unsupported_agent' ||
          response.error.code === 'no_session'
        ) {
          setChatUnsupported(true)
          setView('terminal')
          return
        }
        throw new Error(response.error.message || response.error.code)
      }
      const page = response.page ?? {}
      if (!prepend) sessionRef.current = response.session_id
      setItems((current) =>
        prepend
          ? mergeChatItems(current, page.items ?? [], 'prepend')
          : mergeChatItems([], page.items ?? [], 'append'),
      )
      setQueued(response.queued ?? [])
      setStart(page.start ?? -1)
      if (!prepend) {
        endRef.current = page.end ?? 0
        setChatReady(true)
      }
    },
    [api, decodedPaneId],
  )
  // A new session (restart, rewind) replaces the transcript: start over.
  const reloadChat = useCallback(() => {
    setItems([])
    setQueued([])
    endRef.current = 0
    setChatReady(false)
    // Points belong to the session that ended.
    setRewindPoints(undefined)
    void loadChat().catch((reason) => setError(String(reason)))
  }, [loadChat])

  useEffect(() => {
    setView('chat')
    setItems([])
    setQueued([])
    setStart(-1)
    endRef.current = 0
    setChatReady(false)
    setChatUnsupported(false)
    setTerminal('')
    setWorkingStatus({ text: '' })
    setTerminalHistory('')
    setTerminalHistoryEmpty(false)
    setLoadingTerminalHistory(false)
    setTerminalSize({ cols: 80, rows: 24 })
    setDraft('')
    commandCache.current.clear()
    setCommands([])
    setCommandsLoading(false)
    setComposerFocused(false)
    setCommandsDismissed(false)
    revokeAttachmentPreviews(attachmentsRef.current)
    setAttachments([])
    setSending(false)
    setError('')
    setSubagentSheetOpen(false)
    setRewindPoints(undefined)
    scrollMemory.current = { chat: null, terminal: null }
    prependAnchor.current = null
    terminalScrollState.current = {
      scrollTop: 0,
      scrollHeight: 0,
      pinned: true,
      prepending: false,
    }
    void loadChat().catch((reason) => setError(String(reason)))
  }, [decodedPaneId, loadChat])
  useEffect(() => () => revokeAttachmentPreviews(attachmentsRef.current), [])
  useEffect(() => {
    if (view !== 'terminal' || !remote || !pageVisible) return
    let current = true
    let timeout = 0
    const poll = async () => {
      try {
        const result = await api.readHerdrPane(decodedPaneId)
        if (current) setTerminal(result?.read?.text ?? '')
      } catch {
        /* the next read retries; the last screen stays up meanwhile */
      }
      if (current)
        timeout = window.setTimeout(poll, paneWorking ? 2_000 : 10_000)
    }
    void poll()
    return () => {
      current = false
      window.clearTimeout(timeout)
    }
  }, [api, decodedPaneId, pageVisible, paneWorking, remote, view])
  useEffect(() => {
    if (view !== 'terminal' || remote) return
    const socket = api.openJsonSocket(
      `/ws/herdr/screen?pane=${encodeURIComponent(decodedPaneId)}`,
      (event) => {
        if (event.type === 'screen') {
          const read = event.read as { text?: string } | undefined
          if (typeof read?.text === 'string') setTerminal(read.text)
          if (typeof event.cols === 'number' && typeof event.rows === 'number')
            setTerminalSize({ cols: event.cols, rows: event.rows })
        }
      },
    )
    socket.opened.catch(() =>
      api
        .readHerdrPane(decodedPaneId)
        .then((result) => setTerminal(result?.read?.text ?? ''))
        .catch(() => undefined),
    )
    return () => socket.close()
  }, [api, decodedPaneId, remote, view])
  // Opened once the first page is in, so `from` resumes after it. The helper
  // keeps one live socket and reopens from the latest byte offset after gaps.
  useEffect(() => {
    if (!chatReady || !remote || !pageVisible) return
    let current = true
    let timeout = 0
    const poll = async () => {
      try {
        const response = (await api.getHerdrChat(
          decodedPaneId,
          -1,
          60,
        )) as ChatResponse
        if (!current) return
        const page = response.page
        // Polls only fetch the newest page, so a new session, an error
        // (e.g. no session any more) or a page that starts past what is
        // shown (missed items) reloads like the socket's session_changed.
        if (
          response.error ||
          (response.session_id !== undefined &&
            response.session_id !== sessionRef.current) ||
          (typeof page?.start === 'number' && page.start > endRef.current)
        ) {
          current = false
          reloadChat()
          return
        }
        if (page?.items)
          setItems((items) => mergeChatItems(items, page.items ?? [], 'append'))
        if (response.queued) setQueued(response.queued)
        if (typeof page?.end === 'number') endRef.current = page.end
      } catch {
        /* the next poll retries */
      }
      if (current)
        timeout = window.setTimeout(poll, paneWorking ? 2_000 : 10_000)
    }
    timeout = window.setTimeout(poll, paneWorking ? 2_000 : 10_000)
    return () => {
      current = false
      window.clearTimeout(timeout)
    }
  }, [
    api,
    chatReady,
    decodedPaneId,
    pageVisible,
    paneWorking,
    reloadChat,
    remote,
  ])
  useEffect(() => {
    if (!chatReady || remote) return
    const resync = createChatResync({
      getEnd: () => endRef.current,
      open: (from, onMessage, onClose) => {
        const socket = api.openJsonSocket(
          `/ws/herdr/chat?pane=${encodeURIComponent(decodedPaneId)}&from=${from}`,
          onMessage,
        )
        socket.onClose(onClose)
        return socket
      },
      onEvent: (event) => {
        if (event.type === 'items' && Array.isArray(event.items)) {
          setItems((current) =>
            mergeChatItems(current, event.items as ChatItem[], 'append'),
          )
          if (typeof event.end === 'number') endRef.current = event.end
        }
        if (event.type === 'queued' && Array.isArray(event.queued))
          setQueued(event.queued as Array<{ id: string; text: string }>)
        if (event.type === 'session_changed') reloadChat()
      },
    })
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') resync.visible()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    resync.start()
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      resync.stop()
    }
  }, [api, chatReady, decodedPaneId, reloadChat, remote])

  const blockedPrompt = useMemo(() => {
    if (pane?.agent_status !== 'blocked') return null
    const prompt = parseBlockedPrompt(stripAnsi(terminal))
    if (!prompt) return null
    // The screen gives the menu; the transcript gives the agent's exact words.
    const question = pendingAgentQuestion(
      items,
      prompt.options.map((option) => option.label),
    )
    return question ? { ...prompt, question } : prompt
  }, [items, pane?.agent_status, terminal])
  const paneTitle = pane ? paneDisplayTitle(pane).title : undefined
  // The header already shows the task title when it is the pane's title.
  const turnTitle = pane ? paneTurnTitle(pane) : undefined
  const blockedContext = turnTitle !== paneTitle ? turnTitle : undefined
  useEffect(() => {
    if (pane?.agent_status !== 'blocked' || terminal) return
    void api
      .readHerdrPane(decodedPaneId)
      .then((result) => setTerminal(result?.read?.text ?? ''))
      .catch(() => undefined)
  }, [api, decodedPaneId, pane?.agent_status, terminal])
  useEffect(() => {
    if (!pane?.agent?.toLowerCase().includes('claude')) return
    const working = pane.agent_status === 'working'
    let current = true
    let timeout = 0
    const poll = async () => {
      try {
        const result = await api.readHerdrPane(decodedPaneId)
        if (!current) return
        const status = agentStatusLine(result?.read?.text ?? '')
        workingPollState.current.statusLive = status.live
        if (status.live) {
          setWorkingStatus((previous) => ({
            text: status.text,
            startedAt:
              status.elapsedMs === undefined
                ? (previous.startedAt ?? Date.now())
                : Date.now() - status.elapsedMs,
          }))
        }
        const stoppedAt = workingPollState.current.stoppedAt
        if (
          working ||
          (stoppedAt !== undefined &&
            Date.now() - stoppedAt < (status.live ? 60_000 : 4_000))
        )
          timeout = window.setTimeout(poll, working ? 2_000 : 800)
      } catch {
        if (current && working) timeout = window.setTimeout(poll, 2_000)
      }
    }
    const stoppedAt = workingPollState.current.stoppedAt
    const tailActive =
      stoppedAt !== undefined &&
      Date.now() - stoppedAt <
        (workingPollState.current.statusLive ? 60_000 : 4_000)
    if (pageVisible && (working || tailActive)) void poll()
    return () => {
      current = false
      window.clearTimeout(timeout)
    }
  }, [api, decodedPaneId, pageVisible, pane?.agent, pane?.agent_status])

  // Each view keeps its own scroll offset; null means "pinned to the bottom",
  // which is also where a view starts and what keeps it following new output.
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollMemory = useRef<Record<'chat' | 'terminal', number | null>>({
    chat: null,
    terminal: null,
  })
  const prependAnchor = useRef<number | null>(null)
  const terminalScrollRef = useRef<HTMLDivElement>(null)
  const terminalScrollState = useRef({
    scrollTop: 0,
    scrollHeight: 0,
    pinned: true,
    prepending: false,
  })
  const rememberScroll = () => {
    const body = bodyRef.current
    if (!body) return
    scrollMemory.current[view] = isPinnedToBottom(body) ? null : body.scrollTop
  }
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const saved = scrollMemory.current[view]
    body.scrollTop = saved ?? body.scrollHeight
    // The chat stays mounted but hidden under the terminal, where live tool
    // and reasoning tails have no box to pin; show their newest lines again.
    if (view === 'chat')
      for (const tail of body.querySelectorAll<HTMLElement>('.live-tail'))
        tail.scrollTop = tail.scrollHeight
  }, [view])
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    if (prependAnchor.current !== null) {
      // Older chat messages were inserted above: keep the same message in view.
      body.scrollTop = body.scrollHeight - prependAnchor.current
      prependAnchor.current = null
      rememberScroll()
    } else if (view === 'chat' && scrollMemory.current.chat === null)
      body.scrollTop = body.scrollHeight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, queued, blockedPrompt])
  useLayoutEffect(() => {
    const scroller = terminalScrollRef.current
    if (!scroller || view !== 'terminal') return
    const previous = terminalScrollState.current
    scroller.scrollTop = nextTerminalScrollTop({
      previousScrollTop: previous.scrollTop,
      previousScrollHeight: previous.scrollHeight,
      nextScrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      prepending: previous.prepending,
      pinned: previous.pinned,
    })
    terminalScrollState.current = {
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      pinned: isPinnedToBottom(scroller),
      prepending: false,
    }
  }, [terminal, terminalHistory, terminalHistoryEmpty, view])
  const loadOlder = () => {
    const body = bodyRef.current
    if (body) prependAnchor.current = body.scrollHeight - body.scrollTop
    void loadChat(start, true).catch((reason) => {
      prependAnchor.current = null
      setError(String(reason))
    })
  }
  const loadTerminalHistory = () => {
    if (loadingTerminalHistory) return
    const scroller = terminalScrollRef.current
    if (scroller)
      terminalScrollState.current = {
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        pinned: isPinnedToBottom(scroller),
        prepending: true,
      }
    setLoadingTerminalHistory(true)
    setTerminalHistoryEmpty(false)
    const source =
      terminalDisplayMode === 'reflow' ? 'recent_unwrapped' : 'recent'
    // herdr sometimes returns only the live screen for format=ansi while
    // format=text still carries scrollback; fall back to plain text then.
    void Promise.all(
      (['ansi', 'text'] as const).map((format) =>
        api.readHerdrPane(decodedPaneId, format, { source, lines: 2000 }),
      ),
    )
      .then(([ansi, text]) => {
        const colored = mergeTerminalHistory(ansi?.read?.text ?? '', terminal)
        const plain = mergeTerminalHistory(text?.read?.text ?? '', terminal)
        const merged =
          colored.text.split('\n').length >= plain.text.split('\n').length
            ? colored
            : plain
        setTerminalHistory(merged.text)
        setTerminalHistoryEmpty(!merged.hasEarlier)
      })
      .catch((reason) => {
        terminalScrollState.current.prepending = false
        setError(String(reason))
      })
      .finally(() => setLoadingTerminalHistory(false))
  }
  // Only the newest unanswered question offers its options as replies.
  const rows = useMemo(() => toMessageRows(items), [items])
  const subagents = useMemo(() => listSubagents(items), [items])
  const activeSubagentCount = useMemo(
    () => runningCount(subagents),
    [subagents],
  )
  const answerableId = useMemo(() => {
    const last = rows.at(-1)
    return last?.questions ? last.id : undefined
  }, [rows])
  const commandAgent = (() => {
    const agent = pane?.agent?.toLowerCase()
    return agent === 'claude' || agent === 'codex' || agent === 'pi'
      ? agent
      : undefined
  })()
  const commandMatch = /^\/(\S*)$/.exec(draft)
  const commandQuery = commandMatch?.[1] ?? ''
  const commandResults = useMemo(
    () => filterHerdrCommands(commands, commandQuery),
    [commandQuery, commands],
  )
  const commandsOpen =
    view === 'chat' &&
    !chatUnsupported &&
    !!commandAgent &&
    !!commandMatch &&
    composerFocused &&
    !commandsDismissed

  useEffect(() => {
    if (!commandsOpen || !commandAgent) return
    const key = `${decodedPaneId}\u0000${commandAgent}`
    const cached = commandCache.current.get(key)
    if (cached) {
      setCommands(cached)
      return
    }
    let current = true
    setCommandsLoading(true)
    void api
      .getHerdrCommands(commandAgent, decodedPaneId)
      .then((response) => {
        if (!current) return
        const merged = mergeHerdrCommands(
          normalizeHerdrCommands(response),
          BUILTIN_HERDR_COMMANDS[commandAgent],
        )
        commandCache.current.set(key, merged)
        setCommands(merged)
      })
      .catch(() => {
        if (!current) return
        const builtins = BUILTIN_HERDR_COMMANDS[commandAgent]
        commandCache.current.set(key, builtins)
        setCommands(builtins)
      })
      .finally(() => {
        if (current) setCommandsLoading(false)
      })
    return () => {
      current = false
    }
  }, [api, commandAgent, commandsOpen, decodedPaneId])

  const selectCommand = (command: HerdrCommand) => {
    setDraft(commandInsertion(command))
    setCommandsDismissed(true)
    composerRef.current?.focus()
  }

  const stopAgent = () =>
    void api.sendHerdrPaneKeys(decodedPaneId, [HERDR_KEY_MAP.escape])

  const placeCaret = (caret: number) =>
    requestAnimationFrame(() => {
      const area = composerRef.current
      if (!area) return
      area.focus()
      area.setSelectionRange(caret, caret)
    })

  /** A `>` block at the draft's end; returns the caret after it. */
  const quoteIntoDraft = (value: string) => {
    const current = draftRef.current
    const next = insertQuote(current, current.length, current.length, value)
    draftRef.current = next.value
    setDraft(next.value)
    return next.caret
  }

  // Points depend on the session and the newest item, so a new user message
  // or a new session misses this key and loads them again.
  const rewindKey = rewindCacheKey(
    api.herdrComputer,
    decodedPaneId,
    sessionRef.current,
    items.at(-1)?.id,
  )
  const wantsRewindPoints =
    actionRow?.message.role === 'user' && !rewindHidden && !chatUnsupported
  useEffect(() => {
    if (!wantsRewindPoints) return
    const cached = rewindPointsRef.current
    // A failed read is retried on the next long-press, not in a loop.
    if (cached?.key === rewindKey) return
    setRewindPoints({ key: rewindKey, status: 'loading' })
    const settle = (next: RewindPointsState) =>
      setRewindPoints((current) =>
        current?.key === rewindKey ? next : current,
      )
    api.getHerdrRewindPoints(decodedPaneId).then(
      (json) =>
        settle({
          key: rewindKey,
          status: 'ready',
          points: parseRewindPoints(json),
        }),
      // Unknown is the same as unsupported here: hide the entry, no error.
      () => settle({ key: rewindKey, status: 'failed' }),
    )
  }, [actionRow, api, decodedPaneId, rewindKey, wantsRewindPoints])

  const openActions = useCallback(
    (row: HerdrMessageRow, point: MessageActionPoint) => {
      // A long-press after a failed read tries the points again.
      setRewindPoints((current) =>
        current?.status === 'failed' ? undefined : current,
      )
      setActionRow(row)
      setActionPoint(point)
    },
    [],
  )

  // Follow a rewind started before this screen was (re)opened. The screen
  // that started it dropped its answer on unmount, so this one applies it.
  useEffect(() => {
    const running = runningRewinds.get(rewindLockKey)
    if (!running) return
    let current = true
    void running.then((result) => {
      if (!current) return
      setRewindRunning(false)
      if (result) finishRewindRef.current(result)
    })
    return () => {
      current = false
    }
  }, [rewindLockKey])

  const loadRewindPreview = useCallback(
    async (messageId: string) =>
      parseRewindPreview(
        await api.getHerdrRewindPreview(decodedPaneId, messageId),
      ),
    [api, decodedPaneId],
  )

  /**
   * After a lost answer, look before telling the user anything: a
   * conversation rewind removes its point, so a point that is gone means it
   * ran and its text comes from the point. A point still listed may belong to
   * a rewind still running on the desktop, and a code-only rewind leaves the
   * points as they were, so both stay unknown.
   */
  const verifyRewind = async (
    point: RewindPoint,
    mode: RewindMode,
    error: unknown,
  ): Promise<RewindResult> => {
    if (mode === 'code' || rewindErrorKey(error).followUp !== 'verify')
      throw error
    const points = await api
      .getHerdrRewindPoints(decodedPaneId)
      .then(parseRewindPoints, () => undefined)
    if (
      !points?.supported ||
      points.points.some((candidate) => candidate.id === point.id)
    )
      throw error
    // Whether files were restored is unknown, so claim only the conversation.
    return {
      text: point.text,
      images: point.images ?? [],
      conversation: true,
      code: false,
    }
  }

  const runRewind = (point: RewindPoint, mode: RewindMode) => {
    const request = api
      .rewindHerdr(decodedPaneId, point.id, mode)
      .then(parseRewindResult)
      .catch((error: unknown) => verifyRewind(point, mode, error))
    const settled = request.then(
      (result) => result,
      () => undefined,
    )
    const lockKey = rewindLockKey
    runningRewinds.set(lockKey, settled)
    setRewindRunning(true)
    void settled.then(() => {
      if (runningRewinds.get(lockKey) === settled)
        runningRewinds.delete(lockKey)
      if (mountedRef.current) setRewindRunning(false)
    })
    return request
  }

  // After an unmount a reopened screen applies the answer instead (see the
  // runningRewinds effect), so this one drops it.
  const finishRewind = (result: RewindResult) => {
    if (!mountedRef.current) return
    setRewindTarget(undefined)
    reloadChat()
    // Only a conversation rewind removes the message; after a code-only one
    // it is still in the chat, so putting it back would invite a resend.
    const text = result.conversation ? result.text : ''
    const images = result.conversation ? result.images.length : 0
    const draftEmpty = !draftRef.current.trim()
    if (text && draftEmpty) {
      draftRef.current = text
      setDraft(text)
    }
    const done =
      result.code && result.files
        ? t('agents.rewind.doneFiles', { count: result.files })
        : t('agents.rewind.done')
    setNotice({
      key: Date.now(),
      message: images
        ? t('agents.rewind.doneWithImages', {
            done,
            images: t('agents.rewind.imagesNotRestored', { count: images }),
          })
        : done,
      // Never overwrite a draft written meanwhile; offer the text instead.
      ...(text && !draftEmpty
        ? {
            actionLabel: t('agents.rewind.putBack'),
            onAction: () => {
              setNotice(undefined)
              setDraft((current) =>
                [current.trimEnd(), text].filter(Boolean).join('\n\n'),
              )
              composerRef.current?.focus()
            },
          }
        : {}),
    })
  }
  const finishRewindRef = useRef(finishRewind)
  finishRewindRef.current = finishRewind

  // The sheet shows the error; this does what it implies for the screen.
  const handleRewindFailure = (failure: RewindFailure) => {
    if (!mountedRef.current) return
    if (failure.followUp === 'refreshPoints') setRewindPoints(undefined)
    else if (failure.followUp === 'hide') setRewindHidden(true)
    // Unknown outcome: reread chat and points rather than sending again.
    else if (failure.followUp === 'reload' || failure.followUp === 'verify')
      reloadChat()
  }

  const rewindAction = ((): MessageAction | undefined => {
    if (!actionRow || !wantsRewindPoints) return undefined
    const entry = {
      id: 'rewind',
      icon: Undo2,
      label: t('agents.rewind.action'),
      tone: 'danger' as const,
    }
    const pending = {
      ...entry,
      pending: true,
      onSelect: () => undefined,
    }
    if (rewindPoints?.key !== rewindKey || rewindPoints.status === 'loading')
      return pending
    if (rewindPoints.status === 'failed' || !rewindPoints.points.supported)
      return undefined
    const point = rewindPoints.points.points.find(
      (candidate) =>
        candidate.id === actionRow.id && candidate.modes.length > 0,
    )
    if (!point) return undefined
    if (rewindRunning) return pending
    const agent = rewindPoints.points.agent ?? pane?.agent ?? undefined
    return {
      ...entry,
      onSelect: () => {
        void haptic('light')
        setActionRow(undefined)
        if (runningRewinds.has(rewindLockKey)) return
        setRewindTarget({ point, agent })
      },
    }
  })()

  const messageActions = ((): MessageAction[] => {
    if (!actionRow) return []
    const row = actionRow
    const text = messageText(row.message.parts)
    return [
      {
        id: 'copy',
        icon: Copy,
        label: t('message.actions.copy'),
        onSelect: () => {
          void haptic('light')
          void copyText(text)
          setActionRow(undefined)
        },
      },
      {
        id: 'select',
        icon: TextSelection,
        label: t('message.actions.select'),
        onSelect: () => {
          setSelectableRow(row)
          setActionRow(undefined)
        },
      },
      ...(text.trim()
        ? [
            {
              id: 'quote',
              icon: Quote,
              label: t('message.actions.quote'),
              onSelect: () => {
                void haptic('light')
                const caret = quoteIntoDraft(quotableMessageText(text))
                setActionRow(undefined)
                placeCaret(caret)
              },
            },
            // Herdr has no message-level branch or delete route; share only.
            messageShareAction(t, () => {
              setActionRow(undefined)
              void shareText(text)
            }),
          ]
        : []),
      ...(rewindAction ? [rewindAction] : []),
    ]
  })()

  const shareText = async (text: string) => {
    try {
      const shared = await shareMessageText(text)
      if (shared === 'copied')
        setNotice({
          key: Date.now(),
          message: t('message.actions.copiedInsteadOfShared'),
        })
    } catch (reason) {
      setError(String(reason))
    }
  }

  const inputError = (reason: unknown) => {
    // The tunnel can reject with a DOMException from a different realm.
    if (
      reason &&
      typeof reason === 'object' &&
      'name' in reason &&
      (reason.name === 'AbortError' || reason.name === 'TimeoutError')
    )
      return t('agents.recovery.sendTimedOut')
    return reason instanceof Error ? reason.message : t('agents.sendFailed')
  }

  const beginInput = () => {
    setSending(true)
    setError('')
  }
  const dispatchingInput = () => {
    // The input RPC owns wake from here, even if the snapshot arrives late.
    observedOnOpen.current = true
    setSendingWake(paneSleeping && sleepSupported !== false)
  }
  const finishInput = () => {
    setSending(false)
    setSendingWake(false)
  }
  const messageCapabilities = useMemo<MessageCapabilities>(
    () => ({
      renderMarkdown: (text, options) => (
        <MarkdownContent text={text} math={options?.math} />
      ),
      renderImage: (source, name) => (
        <RelayImage api={api} source={source} name={name} />
      ),
    }),
    [api],
  )
  const send = async (text = draft, skipMenuGuard = false) => {
    const prompt = text.trim()
    const pendingAttachments = view === 'chat' ? attachments : []
    if (
      wakingOnOpen ||
      (!skipMenuGuard && sending) ||
      composing ||
      (view === 'chat' && !prompt && pendingAttachments.length === 0)
    )
      return
    beginInput()
    try {
      if (view === 'terminal') {
        dispatchingInput()
        if (text) await api.sendHerdrPaneText(decodedPaneId, text)
        await api.sendHerdrPaneKeys(decodedPaneId, [HERDR_KEY_MAP.enter])
      } else {
        // Input itself wakes the pane; a terminal read here cannot wake it.
        if (
          !skipMenuGuard &&
          !paneSleeping &&
          pane?.agent_status !== 'blocked'
        ) {
          try {
            const screen = await api.readHerdrPane(decodedPaneId)
            if (
              detectOpenMenu(screen?.read?.text ?? '')?.kind === 'cursor-list'
            ) {
              setPendingMenuSend(text)
              return
            }
          } catch {
            // Best effort only: a failed read must never block a chat send.
          }
        }
        const paths: string[] = []
        for (const attachment of pendingAttachments) {
          if (!isPendingAttachment(attachment)) continue
          let blob = attachment.pending.blob
          let mediaType = attachment.mediaType
          let temporaryPreview = ''
          if (attachment.kind === 'image') {
            const processed = await downscaleImage(
              new File([blob], attachment.name, { type: mediaType }),
              HERDR_MAX_UPLOAD_BYTES,
            )
            blob = new Blob([processed.bytes.slice().buffer], {
              type: processed.mediaType,
            })
            mediaType = processed.mediaType
            temporaryPreview = processed.previewUrl
          }
          try {
            const bytes = new Uint8Array(await blob.arrayBuffer())
            const plan = planHerdrUpload(bytes.byteLength)
            if (plan === 'tooLarge')
              throw new Error(
                t('composer.attachments.tooLarge', { name: attachment.name }),
              )
            const result =
              plan === 'chunked'
                ? await api.herdrUploadChunked(
                    bytes,
                    mediaType,
                    attachment.name,
                    { chunkBytes: HERDR_CHUNK_BYTES },
                  )
                : await api.herdrUpload(bytes, mediaType, attachment.name)
            paths.push(result.path)
          } finally {
            if (temporaryPreview) URL.revokeObjectURL(temporaryPreview)
          }
        }
        const herdrPrompt = buildHerdrPrompt(paths, prompt)
        dispatchingInput()
        if (pane?.agent_status === 'blocked')
          await api.sendHerdrBlockedText(decodedPaneId, herdrPrompt)
        else {
          await api.promptHerdrAgent(decodedPaneId, herdrPrompt)
          const commandName = /^\/(\S+)/.exec(prompt)?.[1]?.toLowerCase()
          const availableCommands =
            commands.length > 0
              ? commands
              : commandAgent
                ? BUILTIN_HERDR_COMMANDS[commandAgent]
                : []
          if (
            commandName &&
            availableCommands.find(
              (command) => command.name.toLowerCase() === commandName,
            )?.interactive
          )
            setView('terminal')
        }
      }
      if (paneSleeping) setOpeningWake('done')
      if (text === draft) {
        setDraft((current) => (current === draft ? '' : current))
        revokeAttachmentPreviews(pendingAttachments)
        setAttachments([])
      }
    } catch (reason) {
      if (
        reason &&
        typeof reason === 'object' &&
        'code' in reason &&
        reason.code === 'agent_blocked'
      ) {
        void api
          .readHerdrPane(decodedPaneId)
          .then((result) => setTerminal(result?.read?.text ?? ''))
          .catch(() => undefined)
        return
      }
      setError(
        reason instanceof HerdrUploadUnsupportedError
          ? t('composer.attachments.updateDesktop')
          : inputError(reason),
      )
    } finally {
      finishInput()
    }
  }
  // Rows get one stable answer handler so they can skip re-rendering; it
  // always calls the latest send.
  const sendRef = useRef(send)
  sendRef.current = send
  const answerQuestion = useCallback(
    (label: string) => void sendRef.current(label),
    [],
  )
  const closeMenuAndSend = async () => {
    const text = pendingMenuSend
    if (text === null || inputBusy) return
    beginInput()
    try {
      dispatchingInput()
      await api.sendHerdrPaneKeys(decodedPaneId, [HERDR_KEY_MAP.escape])
      await new Promise((resolve) => window.setTimeout(resolve, 350))
      const screen = await api.readHerdrPane(decodedPaneId)
      if (detectOpenMenu(screen?.read?.text ?? '')) {
        setPendingMenuSend(null)
        setError(t('agents.menuStillOpen'))
        return
      }
      setPendingMenuSend(null)
      await send(text, true)
    } catch (reason) {
      setError(inputError(reason))
    } finally {
      finishInput()
    }
  }
  const choose = async (optionNumber: number) => {
    if (inputBusy) return
    beginInput()
    try {
      dispatchingInput()
      await api.chooseHerdrMenuOption(
        decodedPaneId,
        blockedPrompt?.selectedIndex,
        optionNumber,
      )
    } catch (reason) {
      setError(inputError(reason))
    } finally {
      finishInput()
    }
  }
  const sendTerminalKey = async (key: TerminalKey) => {
    if (inputBusy) return
    beginInput()
    dispatchingInput()
    try {
      await api.sendHerdrPaneKeys(decodedPaneId, [HERDR_KEY_MAP[key]])
      if (paneSleeping) setOpeningWake('done')
    } catch (reason) {
      setError(inputError(reason))
    } finally {
      finishInput()
    }
  }

  const galleryImages = useMemo(
    () =>
      rows.flatMap((row) =>
        (row.message.parts ?? []).flatMap((part) =>
          part.type === 'file' &&
          typeof part.url === 'string' &&
          typeof part.mediaType === 'string' &&
          part.mediaType.startsWith('image/')
            ? [
                {
                  source: part.url,
                  name:
                    typeof part.filename === 'string' ? part.filename : 'image',
                },
              ]
            : [],
        ),
      ),
    [rows],
  )
  const voice = useVoiceInput({
    surface: 'herdr',
    draft: () => composerRef.current?.value ?? draft,
    // send() takes the text itself, so no extra render is needed.
    onSend: (spoken) => {
      if (inputBusy) {
        setDraft((current) =>
          [current.trimEnd(), spoken].filter(Boolean).join('\n\n'),
        )
      } else void send(spoken)
    },
    onInsert: (spoken, at) => {
      const next = dictationInsertion(
        composerRef.current,
        composerRef.current?.value ?? draft,
        spoken,
        at,
      )
      setDraft(next.value)
      requestAnimationFrame(() => {
        const area = composerRef.current
        area?.focus()
        area?.setSelectionRange(next.caret, next.caret)
      })
    },
    textareaRef: composerRef,
  })

  return (
    <ImageGalleryProvider images={galleryImages}>
      <section className="root-page agent-pane-page">
        <ScopedRootHeader
          title={
            <>
              {pane?.agent ? (
                <AgentMark
                  agent={
                    pane.agent_session &&
                    typeof pane.agent_session === 'object' &&
                    'agent' in pane.agent_session &&
                    typeof pane.agent_session.agent === 'string'
                      ? pane.agent_session.agent
                      : pane.agent
                  }
                />
              ) : null}
              <span>{paneTitle || t('agents.agent')}</span>
            </>
          }
          childOnPhone
          actions={
            <div
              className="agent-view-toggle"
              role="group"
              aria-label={t('agents.view')}
            >
              {chatUnsupported ? null : (
                <button
                  aria-label={t('agents.chat')}
                  aria-pressed={view === 'chat'}
                  onClick={() => setView('chat')}
                >
                  <MessageCircle size={15} />
                  <span>{t('agents.chat')}</span>
                </button>
              )}
              <button
                aria-label={t('agents.terminal')}
                aria-pressed={view === 'terminal'}
                onClick={() => setView('terminal')}
              >
                <SquareTerminal size={15} />
                <span>{t('agents.terminal')}</span>
              </button>
            </div>
          }
        />
        <div
          className={`agent-pane-body agent-pane-body-${view}`}
          ref={bodyRef}
          onScroll={rememberScroll}
        >
          {view === 'chat' && blockedPrompt ? (
            <aside className="agent-blocked-card">
              <span>{t('agents.needsYou')}</span>
              {blockedContext ? (
                <small className="agent-blocked-context">
                  {blockedContext}
                </small>
              ) : null}
              <strong>{blockedPrompt.question}</strong>
              <div className="agent-menu-options">
                {blockedPrompt.options.map((option, index) => (
                  <button
                    className={`chip-button agent-menu-option${index === blockedPrompt.selectedIndex ? ' active' : ''}`}
                    disabled={inputBusy}
                    key={option.number}
                    onClick={() => void choose(option.number)}
                    title={option.label}
                    aria-label={`${option.number}. ${option.label}`}
                  >
                    <span>{option.number}.</span> {option.label}
                  </button>
                ))}
              </div>
            </aside>
          ) : null}
          {/* The chat stays mounted under the terminal: mounting a long
              transcript again on every switch back was a ~100 ms stall. */}
          <div
            className="agent-chat"
            aria-live="polite"
            hidden={view !== 'chat'}
          >
            {start > 0 ? (
              <button
                className="quiet-text-button agent-load-older"
                onClick={loadOlder}
              >
                {t('agents.loadOlder')}
              </button>
            ) : null}
            {rows.map((row) => (
              <HerdrChatMessage
                key={row.id}
                row={row}
                onActions={openActions}
                capabilities={messageCapabilities}
                onAnswer={
                  row.id === answerableId && !inputBusy
                    ? answerQuestion
                    : undefined
                }
              />
            ))}
            {queued.map((item) => (
              <article className="agent-message queued" key={item.id}>
                {item.text}
              </article>
            ))}
          </div>
          {view === 'terminal' ? (
            <div className="agent-terminal-workspace">
              {chatUnsupported ? (
                <p className="agent-terminal-note">
                  {t('agents.chatUnsupported')}
                </p>
              ) : null}
              <div
                className="agent-terminal-card"
                style={
                  {
                    '--agent-terminal-bg': TERMINAL_COLORS.bg,
                    '--agent-terminal-fg': TERMINAL_COLORS.fg,
                  } as CSSProperties
                }
              >
                <button
                  className="quiet-icon-button agent-terminal-mode"
                  aria-label={
                    terminalDisplayMode === 'reflow'
                      ? t('agents.terminalUseGrid')
                      : t('agents.terminalUseReflow')
                  }
                  title={
                    terminalDisplayMode === 'reflow'
                      ? t('agents.terminalUseGrid')
                      : t('agents.terminalUseReflow')
                  }
                  data-sidebar-swipe-exclude
                  onClick={toggleTerminalDisplayMode}
                >
                  {/* Icon and text both show the current mode; aria names the action. */}
                  {terminalDisplayMode === 'reflow' ? (
                    <WrapText size={14} />
                  ) : (
                    <Grid3X3 size={14} />
                  )}
                  <span>
                    {terminalDisplayMode === 'reflow'
                      ? t('agents.terminalModeFit')
                      : t('agents.terminalModeGrid')}
                  </span>
                </button>
                <div
                  className={`agent-terminal-scroll agent-terminal-scroll-${terminalDisplayMode}`}
                  ref={terminalScrollRef}
                  data-terminal-metrics-host=""
                  onScroll={(event) => {
                    const scroller = event.currentTarget
                    terminalScrollState.current = {
                      scrollTop: scroller.scrollTop,
                      scrollHeight: scroller.scrollHeight,
                      pinned: isPinnedToBottom(scroller),
                      prepending: false,
                    }
                    if (
                      scroller.scrollTop === 0 &&
                      !terminalHistory &&
                      !terminalHistoryEmpty
                    )
                      loadTerminalHistory()
                  }}
                >
                  {terminalHistoryEmpty ? (
                    <p className="agent-terminal-note">
                      {t('agents.noEarlierOutput')}
                    </p>
                  ) : (
                    <button
                      className="quiet-text-button agent-load-terminal-history"
                      disabled={loadingTerminalHistory}
                      onClick={loadTerminalHistory}
                    >
                      {t('agents.loadEarlierOutput')}
                    </button>
                  )}
                  <div className="agent-terminal-content">
                    {terminalHistory ? (
                      <TerminalHistory
                        text={terminalHistory}
                        displayMode={terminalDisplayMode}
                      />
                    ) : null}
                    {terminalHistory ? (
                      <div className="agent-terminal-history-gap" />
                    ) : null}
                    <div className="agent-terminal-area">
                      <Suspense
                        fallback={
                          <div className="agent-terminal-loading">
                            {t('agents.terminalWaiting')}
                          </div>
                        }
                      >
                        <TerminalView
                          className="agent-terminal"
                          mode="snapshot"
                          displayMode={terminalDisplayMode}
                          ariaLabel={t('agents.terminalOutput')}
                          frame={{
                            text: terminal,
                            cols: terminalSize.cols,
                            rows: terminalSize.rows,
                          }}
                          waitingText={t('agents.terminalWaiting')}
                        />
                      </Suspense>
                    </div>
                  </div>
                </div>
              </div>
              {keysHidden ? null : (
                <TerminalKeyRow disabled={inputBusy} onKey={sendTerminalKey} />
              )}
            </div>
          ) : null}
          {error ? <p className="settings-error agent-error">{error}</p> : null}
        </div>
        {wakingOnOpen || sendingWake ? (
          <div className="activity-bar agent-working-bar" role="status">
            {t('agents.recovery.waking')}
          </div>
        ) : paneSleeping &&
          sleepSupported !== false &&
          openingWake !== 'done' ? (
          <div className="activity-bar agent-working-bar">
            <span role="status">
              {t(
                openingWake === 'failed'
                  ? 'agents.recovery.wakeFailed'
                  : 'agents.recovery.sleeping',
              )}
            </span>
            {openingWake === 'failed' ? (
              <button
                type="button"
                className="chip-button"
                disabled={inputBusy}
                onClick={() => void wake()}
              >
                {t('agents.recovery.wake')}
              </button>
            ) : null}
          </div>
        ) : null}
        {view === 'chat' &&
        (pane?.agent_status === 'working' || subagents.length > 0) ? (
          <HerdrWorkingBar
            working={pane?.agent_status === 'working'}
            items={items}
            statusText={workingStatus.text}
            statusStartedAt={workingStatus.startedAt}
            leading={
              subagents.length > 0 ? (
                <HerdrSubagentPill
                  agent={pane?.agent}
                  count={activeSubagentCount}
                  onClick={() => setSubagentSheetOpen(true)}
                />
              ) : undefined
            }
            onStop={stopAgent}
          />
        ) : null}
        {pendingMenuSend !== null ? (
          <BottomSheet
            title={t('agents.menuOpenTitle')}
            onClose={() => setPendingMenuSend(null)}
            footer={
              <div className="sheet-actions">
                <button
                  className="secondary"
                  onClick={() => {
                    setPendingMenuSend(null)
                    setView('terminal')
                  }}
                >
                  {t('agents.menuOpenTerminal')}
                </button>
                <button
                  className="primary"
                  disabled={inputBusy}
                  onClick={() => void closeMenuAndSend()}
                >
                  {t('agents.menuCloseAndSend')}
                </button>
              </div>
            }
          >
            <p>{t('agents.menuOpenDescription')}</p>
          </BottomSheet>
        ) : null}
        {subagentSheetOpen ? (
          <HerdrSubagentsSheet
            api={api}
            paneId={decodedPaneId}
            parentAgent={pane?.agent}
            subagents={subagents}
            onClose={() => setSubagentSheetOpen(false)}
          />
        ) : null}
        {actionRow ? (
          <MessageActionSheet
            anchorPoint={actionPoint}
            actions={messageActions}
            onClose={() => setActionRow(undefined)}
          />
        ) : null}
        {selectableRow ? (
          <SelectableTextView
            onQuote={(value) => {
              pendingCaretRef.current = quoteIntoDraft(value)
            }}
            onClose={() => {
              setSelectableRow(undefined)
              const caret = pendingCaretRef.current
              pendingCaretRef.current = undefined
              if (caret !== undefined) placeCaret(caret)
            }}
          >
            <MarkdownContent
              text={messageText(selectableRow.message.parts)}
              math={selectableRow.message.role !== 'user'}
            />
          </SelectableTextView>
        ) : null}
        {rewindTarget ? (
          <HerdrRewindSheet
            point={rewindTarget.point}
            agent={rewindTarget.agent}
            working={paneWorking}
            loadPreview={loadRewindPreview}
            rewind={(mode) => runRewind(rewindTarget.point, mode)}
            onStop={stopAgent}
            onClose={() => setRewindTarget(undefined)}
            onDone={finishRewind}
            onFailure={handleRewindFailure}
          />
        ) : null}
        {notice ? (
          <Snackbar
            key={notice.key}
            message={notice.message}
            actionLabel={notice.actionLabel}
            onAction={notice.onAction}
            onDismiss={() =>
              setNotice((shown) =>
                shown?.key === notice.key ? undefined : shown,
              )
            }
          />
        ) : null}
        {view === 'chat' && !chatUnsupported && api.herdrUploadsSupported ? (
          <ComposerAttachmentTray
            api={api}
            attachments={attachments}
            onChange={setAttachments}
            onAnnotationText={(text) =>
              setDraft((current) =>
                [current.trimEnd(), text].filter(Boolean).join('\n\n'),
              )
            }
          />
        ) : null}
        <footer className="agent-composer">
          {commandsOpen ? (
            <div
              className="agent-command-popover"
              role="listbox"
              aria-label={t('agents.commands')}
            >
              {commandsLoading && commands.length === 0 ? (
                <p className="agent-command-state">
                  {t('agents.commandsLoading')}
                </p>
              ) : commandResults.length === 0 ? (
                <p className="agent-command-state">
                  {t('agents.commandsEmpty')}
                </p>
              ) : (
                commandResults.map((command) => (
                  <button
                    className="agent-command-option"
                    key={`${command.source}:${command.name}`}
                    role="option"
                    aria-selected="false"
                    aria-label={`/${command.name}${command.hint ? ` ${command.hint}` : ''}${command.description ? `: ${command.description}` : ''}`}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      selectCommand(command)
                    }}
                  >
                    <span className="agent-command-copy">
                      <strong>
                        /{command.name}
                        {command.hint ? (
                          <span className="agent-command-hint">
                            {' '}
                            {command.hint}
                          </span>
                        ) : null}
                      </strong>
                      {command.description ? (
                        <span>{command.description}</span>
                      ) : null}
                    </span>
                    <span className="agent-command-source">
                      {t(`agents.commandSource.${command.source}`)}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : null}
          {view === 'chat' && !chatUnsupported && api.herdrUploadsSupported ? (
            <ComposerAttachments
              attachments={attachments}
              onChange={setAttachments}
              onError={setError}
              maxAttachments={6}
              maxFileBytes={HERDR_MAX_UPLOAD_BYTES}
              preprocessImages={false}
            />
          ) : view === 'terminal' ? (
            <button
              className="quiet-icon-button agent-keys-visibility"
              aria-label={
                keysHidden ? t('agents.showKeys') : t('agents.hideKeys')
              }
              aria-pressed={!keysHidden}
              onClick={() =>
                setKeysHidden((current) => {
                  const next = !current
                  saveKeysHidden(next)
                  return next
                })
              }
            >
              {keysHidden ? <Keyboard size={17} /> : <KeyboardOff size={17} />}
            </button>
          ) : null}
          {voice?.view}
          <textarea
            {...voice?.textHold}
            // No capsule around this box: the box itself turns into the hold.
            data-hold-area
            data-charging={voice?.charging || undefined}
            ref={composerRef}
            value={draft}
            aria-label={
              view === 'terminal'
                ? t('agents.terminalText')
                : t('agents.message')
            }
            placeholder={
              view === 'terminal'
                ? t('agents.terminalTextPlaceholder')
                : (voice?.hint ?? t('agents.messagePlaceholder'))
            }
            rows={1}
            onChange={(event) => {
              setDraft(event.target.value)
              setCommandsDismissed(false)
            }}
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={(event) => {
              if (composing) return
              if (commandsOpen && event.key === 'Escape') {
                event.preventDefault()
                setCommandsDismissed(true)
                return
              }
              if (view === 'terminal') {
                const key = keyboardTerminalKey(event)
                const editsComposer =
                  draft.length > 0 &&
                  (key === 'backspace' ||
                    key === 'left' ||
                    key === 'right' ||
                    key === 'up' ||
                    key === 'down')
                if (key && !editsComposer) {
                  event.preventDefault()
                  void sendTerminalKey(key)
                  return
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void send()
                }
                return
              }
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                void send()
              }
            }}
          />
          {/* Chat rests on the mic until there is something to send; the
              terminal keeps its Enter. */}
          <ComposerSendAction
            mic={view === 'chat' ? voice?.mic : undefined}
            empty={!draft.trim() && attachments.length === 0}
            className="quiet-icon-button agent-send agent-mic"
          >
            <button
              className="quiet-icon-button agent-send"
              aria-label={
                view === 'terminal' ? t('agents.enter') : t('agents.send')
              }
              disabled={
                (view === 'chat' &&
                  !draft.trim() &&
                  attachments.length === 0) ||
                inputBusy
              }
              onMouseDown={(event) => {
                // Keep the keyboard and footer in place until activation.
                if (
                  event.button === 0 &&
                  document.activeElement === composerRef.current
                )
                  event.preventDefault()
              }}
              onClick={() => {
                if (composing) return
                void send()
                composerRef.current?.blur()
              }}
            >
              {view === 'terminal' ? (
                <CornerDownLeft size={19} />
              ) : (
                <Send size={19} />
              )}
            </button>
          </ComposerSendAction>
        </footer>
      </section>
    </ImageGalleryProvider>
  )
}

function TerminalHistory({
  text,
  displayMode,
}: {
  text: string
  displayMode: SnapshotDisplayMode
}) {
  return (
    <pre
      className={`agent-terminal-history agent-terminal-history-${displayMode}`}
      data-history-first-line={stripAnsi(text).split('\n')[0] ?? ''}
      style={{
        backgroundColor: TERMINAL_COLORS.bg,
        color: TERMINAL_COLORS.fg,
        // Match the live xterm's computed metrics (TerminalView sets these on
        // the data-terminal-metrics-host scroller); tokens are the fallback.
        fontSize: 'var(--terminal-font-size, var(--text-xs))',
        lineHeight: 'var(--terminal-line-height, var(--leading-tight))',
      }}
    >
      {parseAnsi(text).map((segment, index) => (
        <span style={ansiStyle(segment.style)} key={index}>
          {segment.text}
        </span>
      ))}
    </pre>
  )
}

function ansiStyle(style: AnsiStyle) {
  return {
    color: style.fg,
    backgroundColor: style.bg,
    fontWeight: style.bold ? 700 : undefined,
    fontStyle: style.italic ? 'italic' : undefined,
    textDecoration: style.underline ? 'underline' : undefined,
    opacity: style.dim ? 0.65 : undefined,
    filter: style.inverse ? 'invert(1)' : undefined,
  }
}

function AgentQuestions({
  questions,
  onAnswer,
}: {
  questions: AgentQuestion[]
  onAnswer?: (label: string) => void
}) {
  return (
    <div className="agent-question">
      {questions.map((question, index) => (
        <div key={index}>
          {question.question ? <strong>{question.question}</strong> : null}
          <div className="agent-question-options">
            {question.options.map((option) => (
              <button
                key={option.label}
                className="chip-button"
                disabled={!onAnswer}
                title={option.description}
                onClick={() => onAnswer?.(option.label)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

const TERMINAL_KEYS: Array<{
  key: TerminalKey
  label: string
  aria:
    | 'terminalKeyEscape'
    | 'terminalKeyInterrupt'
    | 'terminalKeyEnter'
    | 'terminalKeyTab'
    | 'terminalKeyBacktab'
    | 'terminalKeyUp'
    | 'terminalKeyDown'
    | 'terminalKeyLeft'
    | 'terminalKeyRight'
    | 'terminalKeyBackspace'
}> = [
  { key: 'escape', label: 'esc', aria: 'terminalKeyEscape' },
  { key: 'interrupt', label: '⌃C', aria: 'terminalKeyInterrupt' },
  { key: 'enter', label: '⏎', aria: 'terminalKeyEnter' },
  { key: 'backspace', label: '⌫', aria: 'terminalKeyBackspace' },
  { key: 'tab', label: 'tab', aria: 'terminalKeyTab' },
  { key: 'backtab', label: '⇧tab', aria: 'terminalKeyBacktab' },
  { key: 'up', label: '↑', aria: 'terminalKeyUp' },
  { key: 'down', label: '↓', aria: 'terminalKeyDown' },
  { key: 'left', label: '←', aria: 'terminalKeyLeft' },
  { key: 'right', label: '→', aria: 'terminalKeyRight' },
]

function TerminalKeyRow({
  disabled,
  onKey,
}: {
  disabled: boolean
  onKey: (key: TerminalKey) => void
}) {
  const t = useT()
  return (
    <div
      className="agent-terminal-keys"
      role="toolbar"
      aria-label={t('agents.terminalKeys')}
    >
      <div className="agent-terminal-key-list">
        {TERMINAL_KEYS.map((item) => (
          <button
            className="chip-button"
            key={item.key}
            disabled={disabled}
            aria-label={t(`agents.${item.aria}`)}
            onClick={() => onKey(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const keyboardTerminalKey = (event: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): TerminalKey | undefined => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c')
    return 'interrupt'
  if (event.key === 'Escape') return 'escape'
  if (event.key === 'Tab') return event.shiftKey ? 'backtab' : 'tab'
  if (event.key === 'ArrowUp') return 'up'
  if (event.key === 'ArrowDown') return 'down'
  if (event.key === 'ArrowLeft') return 'left'
  if (event.key === 'ArrowRight') return 'right'
  if (event.key === 'Backspace') return 'backspace'
  return undefined
}

const truncateOption = (label: string, maxLength = 34) =>
  label.length > maxLength
    ? `${label.slice(0, maxLength - 1).trimEnd()}…`
    : label

const isPinnedToBottom = (element: HTMLElement) =>
  element.scrollHeight - element.scrollTop - element.clientHeight < 32

const revokeAttachmentPreviews = (
  attachments: readonly ComposerAttachment[],
) => {
  for (const attachment of attachments)
    if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
}
