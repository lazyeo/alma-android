import { ChevronRight, History, MessageSquare } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BottomSheet } from '../components/BottomSheet'
import { desktopThreadPath } from '../desktopRoutes'
import { useT } from '../i18n'
import { currentLocale } from '../i18n/runtime'
import { threadNavigationOptions } from '../layout/splitLayout'
import type { AlmaApi } from '../relay'
import { SettingsRow } from '../components/SettingsRow'
import {
  formatPastMainUntil,
  type PastMainResult,
  type PastMainThread,
} from './pastMain'

export interface PastConversations {
  /** Undefined until the desktop has answered. */
  result?: PastMainResult
  refresh(): Promise<void>
}

/**
 * What the Alma screen hands its headers (the real thread's and the
 * shell's), so the persona chrome stays stable while the list loads.
 */
export const PastConversationsContext = createContext<
  { desktopId: string; conversations: PastConversations } | undefined
>(undefined)

/**
 * Her former main conversations on the desktop behind `api`. Loads once
 * `enabled` (never on the expand's frames) and again on `refresh`; a
 * failed load keeps the last answer, and an older desktop's 404 stops it.
 */
export function usePastConversations(
  api: AlmaApi | undefined,
  enabled: boolean,
): PastConversations {
  const [entry, setEntry] = useState<{
    api: AlmaApi
    result: PastMainResult
  }>()
  // A reply for the previous desktop must not land on this one.
  const currentApi = useRef(api)
  currentApi.current = api
  const result = api && entry?.api === api ? entry.result : undefined
  const unsupported = result?.status === 'unsupported'
  const refresh = useCallback(async () => {
    if (!api || unsupported) return
    try {
      const next = await api.getPersonalPast()
      if (currentApi.current === api) setEntry({ api, result: next })
    } catch {
      // The list is an extra; a failed load leaves the last answer.
    }
  }, [api, unsupported])
  const latestRefresh = useRef(refresh)
  latestRefresh.current = refresh
  // Once per desktop after the expand; the sheet refreshes on open.
  useEffect(() => {
    if (enabled) void latestRefresh.current()
  }, [enabled, api])
  return useMemo(() => ({ result, refresh }), [result, refresh])
}

/**
 * The Alma header's entry to her past main conversations, shown only when
 * the desktop has some. Read-only: a row opens that thread as a normal
 * thread on this desktop.
 */
export function PastConversationsButton() {
  const context = useContext(PastConversationsContext)
  const result = context?.conversations.result
  if (!context || result?.status !== 'ok' || !result.threads.length) return null
  return (
    <PastConversationsEntry
      desktopId={context.desktopId}
      conversations={context.conversations}
      threads={result.threads}
    />
  )
}

function PastConversationsEntry({
  desktopId,
  conversations,
  threads,
}: {
  desktopId: string
  conversations: PastConversations
  threads: PastMainThread[]
}) {
  const t = useT()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const openThread = (threadId: string) => {
    setOpen(false)
    const path = desktopThreadPath(desktopId, threadId)
    navigate(path, threadNavigationOptions(pathname, path))
  }
  return (
    <>
      <button
        type="button"
        className="header-action-button"
        aria-label={t('threads.personal.past.open')}
        onClick={() => {
          setOpen(true)
          void conversations.refresh()
        }}
      >
        <History size={17} strokeWidth={2} aria-hidden="true" />
      </button>
      {open ? (
        <BottomSheet
          title={t('threads.personal.past.title')}
          onClose={() => setOpen(false)}
        >
          <div className="settings-group">
            {threads.map((thread) => {
              const date = formatPastMainUntil(thread.until, currentLocale())
              return (
                <SettingsRow
                  key={thread.threadId}
                  icon={<MessageSquare size={17} />}
                  title={thread.title || t('common.untitledThread')}
                  secondary={
                    date
                      ? t('threads.personal.past.until', { date })
                      : undefined
                  }
                  trailing={
                    <ChevronRight className="settings-chevron" size={16} />
                  }
                  onClick={() => openThread(thread.threadId)}
                />
              )
            })}
          </div>
        </BottomSheet>
      ) : null}
    </>
  )
}
