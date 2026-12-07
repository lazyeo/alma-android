import {
  BellOff,
  BellRing,
  LoaderCircle,
  MoreHorizontal,
  Plus,
  Moon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { desktopAgentPanePath } from '../desktopRoutes'
import { useT } from '../i18n'
import { useHerdr } from './HerdrProvider'
import { chatPageItems, pendingAgentQuestion } from './lastAssistantText'
import { relative } from '../screens/ThreadListRow'
import {
  parseBlockedPrompt,
  type AgentPaneModel,
  type AgentWorkspaceModel,
  type BlockedPrompt,
} from './model'
import {
  groupPanesByTime,
  type WorkspaceSwitcherItem,
} from './agentsBoardModel'
import { AgentMark } from './AgentMark'
import { useAgentsManage } from './AgentsManage'
import { Highlight } from '../components/Highlight'
import { useLongPress } from '../components/useLongPress'

export const agentStatusClass = (
  status: string,
): 'blocked' | 'working' | 'done' | 'idle' | 'unknown' =>
  status === 'blocked' ||
  status === 'working' ||
  status === 'done' ||
  status === 'idle'
    ? status
    : 'unknown'

interface LivePaneRowProps {
  desktopId: string
  pane: AgentPaneModel
  selected?: boolean
  compact?: boolean
  searchMatch?: { query: string; snippet: string }
  /** Names the workspace in lists that mix workspaces. */
  workspaceLabel?: string
}

interface RecoveryPaneRow {
  agent: string
  title: string
  subtitle: string
  actionLabel: string
  onActivate(): void
  disabled?: boolean
  pending?: boolean
  trailingAction?: ReactNode
}

export function AgentPaneRow(
  props: LivePaneRowProps | { recovery: RecoveryPaneRow },
) {
  if (!('recovery' in props)) return <LiveAgentPaneRow {...props} />
  const { recovery } = props
  return (
    <div className="agent-pane-row-wrap">
      <AgentPaneRowBody
        agent={recovery.agent}
        mark={recovery.agent}
        title={recovery.title}
        subtitle={recovery.subtitle}
        actionLabel={`${recovery.actionLabel}: ${recovery.title}`}
        onActivate={recovery.onActivate}
        disabled={recovery.disabled}
        status={
          recovery.pending ? (
            <LoaderCircle className="spinner" size={16} />
          ) : undefined
        }
      />
      {recovery.trailingAction}
    </div>
  )
}

function LiveAgentPaneRow({
  desktopId,
  pane,
  selected,
  compact = false,
  searchMatch,
  workspaceLabel,
}: LivePaneRowProps) {
  const t = useT()
  const navigate = useNavigate()
  const manage = useAgentsManage()
  const longPress = useLongPress(() => manage.openPane(pane))
  // The split sidebar sits outside ConnectionProvider; resolve the api here.
  const api = useHerdr().apiFor(desktopId)
  const [prompt, setPrompt] = useState<BlockedPrompt | null>(null)
  const [answering, setAnswering] = useState(false)
  useEffect(() => {
    setPrompt(null)
    if (pane.status !== 'blocked' || !api) return
    let cancelled = false
    // Best effort: an older desktop or a failed read keeps the screen text.
    const chat = Promise.resolve()
      .then(() => api.getHerdrChat(pane.id))
      .catch(() => undefined)
    void api
      .readHerdrPane(pane.id, 'text', { source: 'visible' })
      .then(async (result) => {
        const parsed = parseBlockedPrompt(result?.read?.text ?? '')
        if (cancelled) return
        setPrompt(parsed)
        if (!parsed) return
        // The screen gives the menu; the transcript gives the exact words.
        const question = pendingAgentQuestion(
          chatPageItems(await chat),
          parsed.options.map((option) => option.label),
        )
        if (!cancelled && question) setPrompt({ ...parsed, question })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [api, pane.id, pane.status])
  const choose = async (optionNumber: number) => {
    if (!prompt || answering || !api) return
    setAnswering(true)
    try {
      await api.chooseHerdrMenuOption(
        pane.id,
        prompt.selectedIndex,
        optionNumber,
      )
    } finally {
      setAnswering(false)
    }
  }
  // Already viewing a pane (split layout): switching sessions replaces the
  // entry so Back leaves Agents instead of stepping through every session.
  const { paneId: openPaneId } = useParams()
  const changed = pane.lastChangedAt ? relative(pane.lastChangedAt) : ''
  const turnTitle =
    pane.turnTitle && pane.turnTitle !== pane.title ? pane.turnTitle : undefined
  return (
    <div className="agent-pane-row-wrap" {...longPress}>
      <AgentPaneRowBody
        agent={pane.agent}
        mark={pane.sessionAgent ?? pane.agent}
        title={pane.title}
        workspaceLabel={workspaceLabel}
        subtitle={
          searchMatch ? (
            <Highlight text={searchMatch.snippet} query={searchMatch.query} />
          ) : (
            pane.detail
          )
        }
        subtitleClassName={
          searchMatch ? 'agent-pane-search-snippet' : undefined
        }
        changed={changed}
        compact={compact}
        selected={selected}
        onActivate={() =>
          navigate(desktopAgentPanePath(desktopId, pane.id), {
            replace: Boolean(selected || openPaneId),
          })
        }
        indicator={
          pane.sleeping ? (
            <Moon size={12} aria-label={t('agents.recovery.sleeping')} />
          ) : (
            <span className={`agent-status ${agentStatusClass(pane.status)}`} />
          )
        }
        status={
          <span
            className={`agent-status-badge ${agentStatusClass(pane.status)}`}
          >
            {pane.sleeping
              ? t('agents.recovery.sleeping')
              : t(`agents.status.${agentStatusClass(pane.status)}`)}
          </span>
        }
      />
      <button
        className="agent-more-button"
        aria-label={t('agents.tabActions')}
        onClick={() => manage.openPane(pane)}
      >
        <MoreHorizontal size={18} />
      </button>
      {prompt ? (
        <aside className="agent-row-blocked-card">
          {turnTitle ? (
            <span className="agent-blocked-context">{turnTitle}</span>
          ) : null}
          <strong>{prompt.question}</strong>
          <div className="agent-menu-options">
            {prompt.options.map((option, index) => (
              <button
                className={`chip-button agent-menu-option${index === prompt.selectedIndex ? ' active' : ''}`}
                disabled={answering}
                key={option.number}
                aria-label={`${option.number}. ${option.label}`}
                onClick={() => void choose(option.number)}
              >
                <span>{option.number}.</span> {option.label}
              </button>
            ))}
          </div>
        </aside>
      ) : null}
    </div>
  )
}

function AgentPaneRowBody({
  agent,
  mark,
  title,
  workspaceLabel,
  subtitle,
  subtitleClassName,
  changed,
  selected,
  compact,
  actionLabel,
  disabled,
  indicator,
  status,
  onActivate,
}: {
  agent: string
  mark: string
  title: string
  workspaceLabel?: string
  subtitle?: ReactNode
  subtitleClassName?: string
  changed?: string
  selected?: boolean
  compact?: boolean
  actionLabel?: string
  disabled?: boolean
  indicator?: ReactNode
  status?: ReactNode
  onActivate(): void
}) {
  return (
    <div
      className={`agent-pane-row${selected ? ' selected' : ''}${compact ? ' compact' : ''}`}
      role={actionLabel ? 'button' : 'link'}
      tabIndex={disabled ? -1 : 0}
      aria-label={actionLabel}
      aria-disabled={disabled || undefined}
      aria-current={selected ? 'page' : undefined}
      onClick={disabled ? undefined : onActivate}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (!disabled) onActivate()
        }
      }}
    >
      {indicator}
      <AgentMark agent={mark} small muted={!selected} />
      <span className="agent-pane-copy">
        {/* Title first and alone, like thread rows; agent and time are meta. */}
        <span className="agent-pane-title">{title}</span>
        <span className="agent-pane-heading">
          <strong>{agent}</strong>
          {workspaceLabel ? (
            <span className="agent-pane-workspace">{workspaceLabel}</span>
          ) : null}
          {changed ? <small>{changed}</small> : null}
        </span>
        {subtitle ? (
          <span
            className={`agent-pane-turn-title${subtitleClassName ? ` ${subtitleClassName}` : ''}`}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
      {status}
    </div>
  )
}

export function AgentsBoard({
  desktopId,
  workspaces,
  selectedWorkspaceId,
  selectedPaneId,
  mutedWorkspaces,
  compact = false,
  onSelectWorkspace,
  onSetWorkspaceMuted,
}: {
  desktopId: string
  workspaces: WorkspaceSwitcherItem[]
  selectedWorkspaceId?: string
  selectedPaneId?: string
  mutedWorkspaces: string[]
  compact?: boolean
  onSelectWorkspace(workspaceId: string): void
  onSetWorkspaceMuted(workspaceId: string, muted: boolean): void
}) {
  const t = useT()
  const manage = useAgentsManage()
  const switcherRef = useRef<HTMLDivElement>(null)
  const selected = workspaces.find(
    (workspace) => workspace.id === selectedWorkspaceId,
  )
  const muted = selected ? mutedWorkspaces.includes(selected.id) : false
  useEffect(() => {
    const active = switcherRef.current?.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    )
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selectedWorkspaceId])
  return (
    <div className={`agents-board${compact ? ' compact' : ''}`}>
      <div
        ref={switcherRef}
        className="agent-project-switcher"
        role="tablist"
        data-sidebar-swipe-exclude
      >
        {workspaces.map((workspace) => (
          <button
            className={`agent-project-tab${workspace.id === selected?.id ? ' active' : ''}`}
            role="tab"
            aria-selected={workspace.id === selected?.id}
            key={workspace.id}
            onClick={() => onSelectWorkspace(workspace.id)}
          >
            <strong>{workspace.label}</strong>
            <span className="agent-project-counts">
              {workspace.blocked ? (
                <span className="agent-project-count blocked">
                  {t('agents.blockedCount', { count: workspace.blocked })}
                </span>
              ) : null}
              {workspace.working ? (
                <span className="agent-project-count working">
                  {t('agents.workingCount', { count: workspace.working })}
                </span>
              ) : null}
            </span>
          </button>
        ))}
      </div>
      {selected ? (
        <section className="agent-board-project">
          <header>
            <button
              className="agent-workspace-title"
              aria-label={t('agents.workspaceActions')}
              onClick={() => manage.openWorkspace(selected)}
            >
              <h2>{selected.label}</h2>
              <span>
                {t('agents.sessionCount', { count: selected.panes.length })}
              </span>
            </button>
            <div className="agent-header-actions">
              <button
                className="quiet-icon-button"
                aria-label={muted ? t('agents.unmute') : t('agents.mute')}
                onClick={() => onSetWorkspaceMuted(selected.id, !muted)}
              >
                {muted ? <BellOff size={17} /> : <BellRing size={17} />}
              </button>
              <button
                className="quiet-icon-button"
                aria-label={t('agents.newAgentTab')}
                onClick={() => manage.openNewAgentTab(selected)}
              >
                <Plus size={18} />
              </button>
              <button
                className="quiet-icon-button"
                aria-label={t('agents.workspaceActions')}
                onClick={() => manage.openWorkspace(selected)}
              >
                <MoreHorizontal size={18} />
              </button>
            </div>
          </header>
          <div className="agent-pane-list">
            {manage.startingWorkspaceId === selected.id ? (
              <div
                className="agent-pane-row agent-starting-row"
                aria-live="polite"
              >
                <LoaderCircle className="spinner" size={16} />
                <span>{t('agents.starting')}</span>
              </div>
            ) : null}
            {selected.panes.map((pane) => (
              <AgentPaneRow
                desktopId={desktopId}
                pane={pane}
                selected={pane.id === selectedPaneId}
                compact={compact}
                key={pane.id}
              />
            ))}
          </div>
        </section>
      ) : (
        <p className="empty">{t('agents.empty')}</p>
      )}
    </div>
  )
}

/**
 * Every pane on the computer, newest activity first, under Today / Previous
 * 7 Days / Earlier. Workspace actions live in the workspaces view.
 */
export function AgentsRecentList({
  desktopId,
  workspaces,
  selectedPaneId,
  compact = false,
}: {
  desktopId: string
  workspaces: AgentWorkspaceModel[]
  selectedPaneId?: string
  compact?: boolean
}) {
  const t = useT()
  const manage = useAgentsManage()
  const groups = useMemo(
    () => groupPanesByTime(workspaces, Date.now()),
    [workspaces],
  )
  const starting = manage.startingWorkspaceId ? (
    <section className="agent-workspace">
      <div className="agent-pane-list">
        <div className="agent-pane-row agent-starting-row" aria-live="polite">
          <LoaderCircle className="spinner" size={16} />
          <span>{t('agents.starting')}</span>
        </div>
      </div>
    </section>
  ) : null
  if (!groups.length)
    return (
      <>
        {starting}
        <p className="empty">{t('agents.recentEmpty')}</p>
      </>
    )
  return (
    <div className={`agents-list${compact ? ' compact' : ''}`}>
      {starting}
      {groups.map((group) => (
        <section
          className="agent-workspace"
          key={group.id}
          aria-label={t(`agents.timeGroup.${group.id}`)}
        >
          <header>
            <h2>{t(`agents.timeGroup.${group.id}`)}</h2>
            <span>
              {t('agents.sessionCount', { count: group.panes.length })}
            </span>
          </header>
          <div className="agent-pane-list">
            {group.panes.map(({ pane, workspaceLabel }) => (
              <AgentPaneRow
                desktopId={desktopId}
                pane={pane}
                workspaceLabel={workspaceLabel}
                selected={pane.id === selectedPaneId}
                compact={compact}
                key={pane.id}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
