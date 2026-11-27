import { Archive, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  RecoverableListSheet,
  type RecoverableGroup,
} from '../components/RecoverableListSheet'
import { desktopAgentPanePath, THIS_HERDR_COMPUTER } from '../desktopRoutes'
import { useLanguage } from '../i18n'
import type { HerdrArchivedChat } from '../relay/almaApi'
import { AgentPaneRow } from './AgentsBoard'
import { useHerdr } from './HerdrProvider'
import { herdrRecoveryErrorKey } from './recovery'
import './HerdrArchive.css'

export function HerdrArchive({ desktopId }: { desktopId: string }) {
  const { byDesktop, computerFor } = useHerdr()
  const state = byDesktop[desktopId]
  const computerId = computerFor(desktopId)
  if (
    !state?.desktopOnline ||
    !state.supported ||
    state.computerId !== computerId ||
    state.archive === null ||
    (state.archive === undefined && !state.archiveError)
  )
    return null
  return (
    <ArchiveEntry
      key={JSON.stringify([desktopId, computerId])}
      desktopId={desktopId}
      computerId={computerId}
    />
  )
}

function ArchiveEntry({
  desktopId,
  computerId,
}: {
  desktopId: string
  computerId?: string
}) {
  const { t, locale } = useLanguage()
  const { byDesktop, apiFor, refreshArchive } = useHerdr()
  const { archive, archiveError } = byDesktop[desktopId]
  const api = apiFor(desktopId)
  const navigate = useNavigate()
  const location = useLocation()
  const latestLocation = useRef(location.key)
  latestLocation.current = location.key
  const { paneId } = useParams()
  const [open, setOpen] = useState(false)
  const [mutating, setMutating] = useState(false)
  const groups = useMemo(() => groupArchives(archive ?? []), [archive])
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    [locale],
  )
  const refresh = () => refreshArchive(desktopId)
  if (!api) return null

  return (
    <>
      <div className="herdr-archive-entry">
        <button
          className="sheet-row"
          disabled={mutating}
          onClick={() => {
            setOpen(true)
            refresh()
          }}
        >
          <Archive size={17} />
          <span>
            {archive
              ? t('agents.recovery.archiveEntry', { count: archive.length })
              : t('agents.recovery.archiveTitle')}
          </span>
        </button>
      </div>
      {open ? (
        <RecoverableListSheet
          labels={{
            title: t('agents.recovery.archiveTitle'),
            loading: t('agents.recovery.archiveLoading'),
            empty: t('agents.recovery.archiveEmpty'),
            remove: t('agents.recovery.remove'),
            removeTitle: t('agents.recovery.removeTitle'),
            removeDescription: t('agents.recovery.removeDescription'),
          }}
          groups={groups}
          getKey={(chat) => chat.id}
          loading={archive === undefined}
          loadError={
            archiveError ? t('agents.recovery.archiveLoadError') : undefined
          }
          onRetry={refresh}
          onClose={() => setOpen(false)}
          onRecover={async (chat) => {
            setMutating(true)
            try {
              const result = await api.reopenHerdrArchive(chat.id)
              if (!result.pane_id) throw new Error('Missing reopened pane id')
              refresh()
              return { id: result.pane_id, origin: location.key }
            } finally {
              setMutating(false)
            }
          }}
          onRecovered={({ id, origin }) => {
            setOpen(false)
            if (origin !== latestLocation.current) return
            navigate(
              desktopAgentPanePath(
                desktopId,
                id,
                computerId ?? THIS_HERDR_COMPUTER,
              ),
              { replace: Boolean(paneId) },
            )
          }}
          onRemove={async (chat) => {
            setMutating(true)
            try {
              const { ok } = await api.removeHerdrArchive(chat.id)
              refresh()
              if (!ok)
                throw Object.assign(new Error('Archive not found'), {
                  code: 'not_found',
                })
            } finally {
              setMutating(false)
            }
          }}
          errorMessage={(reason) => t(herdrRecoveryErrorKey(reason))}
          renderRow={(chat, actions) => {
            const title = chat.title || chat.tab || chat.agent
            const reason = t(
              chat.reason === 'auto'
                ? 'agents.recovery.archiveAuto'
                : 'agents.recovery.archiveManual',
            )
            const timestamp = new Date(chat.archived_at)
            const subtitle = Number.isNaN(timestamp.valueOf())
              ? reason
              : `${date.format(timestamp)} — ${reason}`
            return (
              <AgentPaneRow
                recovery={{
                  agent: chat.agent,
                  title,
                  subtitle,
                  actionLabel: t('agents.recovery.reopen'),
                  onActivate: actions.recover,
                  disabled: actions.disabled,
                  pending: actions.pending,
                  trailingAction: (
                    <button
                      className="agent-more-button"
                      aria-label={`${t('agents.recovery.remove')}: ${title}`}
                      disabled={actions.disabled}
                      onClick={actions.confirmRemove}
                    >
                      <Trash2 size={17} />
                    </button>
                  ),
                }}
              />
            )
          }}
        />
      ) : null}
    </>
  )
}

function groupArchives(
  chats: readonly HerdrArchivedChat[],
): RecoverableGroup<HerdrArchivedChat>[] {
  const groups = new Map<
    string,
    { id: string; label: string; items: HerdrArchivedChat[] }
  >()
  for (const chat of [...chats].sort((a, b) => b.archived_at - a.archived_at)) {
    const id = chat.workspace_id
    const group = groups.get(id)
    if (group) group.items.push(chat)
    else
      groups.set(id, {
        id,
        label: chat.workspace || chat.folder || id,
        items: [chat],
      })
  }
  return [...groups.values()]
}
