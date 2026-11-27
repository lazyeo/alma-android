import {
  Archive,
  LoaderCircle,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
} from 'lucide-react'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { BottomSheet } from '../components/BottomSheet'
import { desktopAgentPanePath, desktopAgentsPath } from '../desktopRoutes'
import { useT } from '../i18n'
import type { AlmaApi } from '../relay/almaApi'
import { firstString, type HerdrAgentKind } from './manage'
import type { AgentPaneModel, AgentWorkspaceModel } from './model'
import { useHerdr } from './HerdrProvider'
import { herdrRecoveryErrorKey } from './recovery'

type Target =
  | { kind: 'pane'; pane: AgentPaneModel }
  | { kind: 'workspace'; workspace: AgentWorkspaceModel }

type EditTarget =
  | { kind: 'pane'; id: string; value: string }
  | { kind: 'workspace'; id: string; value: string }

type AgentPicker = {
  api: AlmaApi
  workspace?: AgentWorkspaceModel
  installed?: readonly HerdrAgentKind[]
}

interface AgentsManageValue {
  openPane(pane: AgentPaneModel): void
  openWorkspace(workspace: AgentWorkspaceModel): void
  openNewAgentTab(workspace: AgentWorkspaceModel): void
  openNewWorkspace(): void
  startingWorkspaceId?: string
}

const Context = createContext<AgentsManageValue | null>(null)

const unavailableManage: AgentsManageValue = {
  openPane: () => undefined,
  openWorkspace: () => undefined,
  openNewAgentTab: () => undefined,
  openNewWorkspace: () => undefined,
}

export function useAgentsManage() {
  return useContext(Context) ?? unavailableManage
}

/**
 * The agents to offer, with the desktop's default first as the desktop would
 * pick it; a default that isn't installed isn't offered.
 */
const kindsFor = (
  installed: readonly HerdrAgentKind[],
  defaultKind?: HerdrAgentKind,
) =>
  defaultKind && installed.includes(defaultKind)
    ? [defaultKind, ...installed.filter((kind) => kind !== defaultKind)]
    : installed

export function AgentsManageProvider({
  desktopId,
  children,
}: {
  desktopId: string
  children: ReactNode
}) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { paneId } = useParams()
  const currentLocation = useRef<typeof location>()
  useLayoutEffect(() => {
    currentLocation.current = location
    return () => {
      currentLocation.current = undefined
    }
  }, [location])
  const herdr = useHerdr()
  const api = herdr.apiFor(desktopId)
  const state = herdr.byDesktop[desktopId]
  const scopedState =
    state?.computerId === herdr.computerFor(desktopId) ? state : undefined
  const [target, setTarget] = useState<Target>()
  const [editing, setEditing] = useState<EditTarget>()
  const [closing, setClosing] = useState<Target>()
  const [picker, setPicker] = useState<AgentPicker>()
  const [archiving, setArchiving] = useState<AgentPaneModel>()
  const [recoveryError, setRecoveryError] = useState<string>()
  const [sleepChanging, setSleepChanging] = useState(false)
  const [workspaceLabel, setWorkspaceLabel] = useState('')
  const [workspaceChoice, setWorkspaceChoice] = useState<HerdrAgentKind>()
  const [busy, setBusy] = useState(false)
  const [startingWorkspaceId, setStartingWorkspaceId] = useState<string>()
  const [error, setError] = useState<string>()
  const [desktopDefault, setDesktopDefault] = useState<{
    api: AlmaApi
    kind?: HerdrAgentKind
  }>()
  useEffect(() => {
    setPicker((current) => (current?.api === api ? current : undefined))
    setTarget(undefined)
    if (!api) return
    let current = true
    void api.getDefaultHerdrAgent().then((kind) => {
      if (current) setDesktopDefault({ api, kind })
    })
    return () => {
      current = false
    }
  }, [api])

  const activePicker = picker?.api === api ? picker : undefined
  const agentWorkspace = activePicker?.workspace
  const installed = activePicker?.installed
  const defaultKind =
    desktopDefault?.api === api ? desktopDefault?.kind : undefined
  const waitingForWorkspaceAgent = Boolean(workspaceChoice && !installed)
  const workspaceKind =
    workspaceChoice && installed?.includes(workspaceChoice)
      ? workspaceChoice
      : undefined

  const openAgentPicker = (workspace?: AgentWorkspaceModel) => {
    if (!api || busy) return
    const opened = { api, workspace }
    setWorkspaceChoice(workspace ? undefined : defaultKind)
    setPicker(opened)
    // Refresh on each open. Ignore the answer if the picker has since changed.
    void api.getInstalledHerdrAgents().then((installed) => {
      setPicker((current) =>
        current === opened ? { ...opened, installed } : current,
      )
    })
  }

  const fail = (reason: unknown) =>
    setError(reason instanceof Error ? reason.message : String(reason))

  const waitForPane = async (paneId: string) => {
    const deadline = Date.now() + 4_000
    while (Date.now() < deadline) {
      if (
        herdr.byDesktop[desktopId]?.snapshot?.panes?.some(
          (pane) => pane.pane_id === paneId,
        )
      )
        return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }

  const start = async (
    workspace: AgentWorkspaceModel,
    kind: HerdrAgentKind,
  ) => {
    if (!api || busy || !installed?.includes(kind)) return
    setBusy(true)
    setStartingWorkspaceId(workspace.id)
    setPicker(undefined)
    try {
      const cwd = workspace.panes[0]?.cwd
      const created = await api.herdrCreateTab(workspace.id, cwd)
      const paneId = firstString('pane_id', created)
      if (!paneId) throw new Error(t('agents.newTabFailed'))
      await api.herdrStartAgent(kind, paneId)
      await waitForPane(paneId)
      navigate(desktopAgentPanePath(desktopId, paneId))
    } catch (reason) {
      fail(reason)
    } finally {
      setBusy(false)
      setStartingWorkspaceId(undefined)
    }
  }

  const createWorkspace = async () => {
    if (!api || busy || waitingForWorkspaceAgent) return
    setBusy(true)
    try {
      const created = await api.herdrCreateWorkspace(
        workspaceLabel.trim() || undefined,
      )
      const paneId = firstString('pane_id', created)
      if (!paneId) throw new Error(t('agents.newWorkspaceFailed'))
      if (workspaceKind) await api.herdrStartAgent(workspaceKind, paneId)
      setPicker(undefined)
      await waitForPane(paneId)
      navigate(desktopAgentPanePath(desktopId, paneId))
    } catch (reason) {
      fail(reason)
    } finally {
      setBusy(false)
    }
  }

  const rename = async () => {
    if (!api || !editing || busy || !editing.value.trim()) return
    setBusy(true)
    try {
      if (editing.kind === 'pane')
        await api.herdrRenameTab(editing.id, editing.value.trim())
      else await api.herdrRenameWorkspace(editing.id, editing.value.trim())
      setEditing(undefined)
    } catch (reason) {
      fail(reason)
    } finally {
      setBusy(false)
    }
  }

  const close = async () => {
    if (!api || !closing || busy) return
    setBusy(true)
    try {
      if (closing.kind === 'pane' && closing.pane.tabId)
        await api.herdrCloseTab(closing.pane.tabId)
      if (closing.kind === 'workspace')
        await api.herdrCloseWorkspace(closing.workspace.id)
      setClosing(undefined)
    } catch (reason) {
      fail(reason)
    } finally {
      setBusy(false)
    }
  }

  const targetPane = target?.kind === 'pane' ? target.pane : undefined
  const livePane =
    targetPane &&
    scopedState?.snapshot?.panes?.find((pane) => pane.pane_id === targetPane.id)
  const sleeping = livePane ? livePane.sleeping : targetPane?.sleeping

  const changeSleep = async (pane: AgentPaneModel) => {
    if (!api || busy) return
    setBusy(true)
    setSleepChanging(true)
    setRecoveryError(undefined)
    try {
      if (sleeping) await api.wakeHerdrPane(pane.id)
      else await api.sleepHerdrPane(pane.id)
      setTarget(undefined)
    } catch (reason) {
      setRecoveryError(t(herdrRecoveryErrorKey(reason)))
    } finally {
      setBusy(false)
      setSleepChanging(false)
    }
  }

  const archive = async () => {
    if (!api || !archiving || busy || !Array.isArray(scopedState?.archive))
      return
    const viewedPaneId = paneId ? decodeURIComponent(paneId) : undefined
    const viewedTabId = scopedState.snapshot?.panes?.find(
      (pane) => pane.pane_id === viewedPaneId,
    )?.tab_id
    const closesViewedTab =
      viewedPaneId === archiving.id ||
      (archiving.tabId !== undefined && archiving.tabId === viewedTabId)
    setBusy(true)
    setRecoveryError(undefined)
    try {
      await api.archiveHerdrPane(archiving.id)
      if (!currentLocation.current) return
      herdr.refreshArchive(desktopId)
      setArchiving(undefined)
      // Archiving closes every pane in the tab. Don't strand a selected pane,
      // or send the user back after they've navigated somewhere else.
      if (closesViewedTab && location === currentLocation.current)
        navigate(desktopAgentsPath(desktopId), {
          replace: true,
          state: { skipHerdrPaneRestore: true },
        })
    } catch (reason) {
      setRecoveryError(t(herdrRecoveryErrorKey(reason)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Context.Provider
      value={{
        openPane: (pane) => {
          if (busy) return
          setRecoveryError(undefined)
          setTarget({ kind: 'pane', pane })
        },
        openWorkspace: (workspace) =>
          setTarget({ kind: 'workspace', workspace }),
        openNewAgentTab: openAgentPicker,
        openNewWorkspace: () => openAgentPicker(),
        startingWorkspaceId,
      }}
    >
      {children}
      {error ? (
        <div className="herdr-manage-error error" role="alert">
          <span>{error}</span>
          <button onClick={() => setError(undefined)}>
            {t('common.close')}
          </button>
        </div>
      ) : null}
      {target ? (
        <BottomSheet
          title={
            target.kind === 'pane'
              ? t('agents.tabActions')
              : t('agents.workspaceActions')
          }
          onClose={() => setTarget(undefined)}
        >
          {recoveryError ? (
            <p className="error" role="alert">
              {recoveryError}
            </p>
          ) : null}
          <div className="sheet-list">
            <button
              disabled={busy}
              className="sheet-row"
              onClick={() => {
                setEditing(
                  target.kind === 'pane'
                    ? {
                        kind: 'pane',
                        id: target.pane.tabId ?? '',
                        value: target.pane.title,
                      }
                    : {
                        kind: 'workspace',
                        id: target.workspace.id,
                        value: target.workspace.label,
                      },
                )
                setTarget(undefined)
              }}
            >
              <Pencil size={18} />
              <span>
                {target.kind === 'pane'
                  ? t('agents.renameTab')
                  : t('agents.renameWorkspace')}
              </span>
            </button>
            {target.kind === 'workspace' ? (
              <button
                className="sheet-row"
                onClick={() => {
                  openAgentPicker(target.workspace)
                  setTarget(undefined)
                }}
              >
                <Plus size={18} />
                <span>{t('agents.newAgentTab')}</span>
              </button>
            ) : null}
            {targetPane && scopedState?.sleepSupported === true ? (
              <button
                className="sheet-row"
                disabled={busy}
                onClick={() => void changeSleep(targetPane)}
              >
                {sleepChanging ? (
                  <LoaderCircle className="spinner" size={18} />
                ) : sleeping ? (
                  <Sun size={18} />
                ) : (
                  <Moon size={18} />
                )}
                <span>
                  {sleeping
                    ? t('agents.recovery.wake')
                    : t('agents.recovery.sleep')}
                </span>
              </button>
            ) : null}
            {targetPane && Array.isArray(scopedState?.archive) ? (
              <button
                className="sheet-row"
                disabled={busy}
                onClick={() => {
                  setRecoveryError(undefined)
                  setArchiving(targetPane)
                  setTarget(undefined)
                }}
              >
                <Archive size={18} />
                <span>{t('agents.recovery.archive')}</span>
              </button>
            ) : null}
            <button
              className="sheet-row danger"
              disabled={busy}
              onClick={() => {
                setClosing(target)
                setTarget(undefined)
              }}
            >
              <Trash2 size={18} />
              <span>
                {target.kind === 'pane'
                  ? t('agents.closeTab')
                  : t('agents.closeWorkspace')}
              </span>
            </button>
          </div>
        </BottomSheet>
      ) : null}
      {archiving ? (
        <BottomSheet
          title={t('agents.recovery.archiveConfirmTitle')}
          onClose={() => setArchiving(undefined)}
          footer={
            <button
              className="danger"
              disabled={busy}
              onClick={() => void archive()}
            >
              {busy ? <LoaderCircle className="spinner" size={16} /> : null}
              {t('agents.recovery.archive')}
            </button>
          }
        >
          <p>{t('agents.recovery.archiveConfirmDescription')}</p>
          {recoveryError ? (
            <p className="error" role="alert">
              {recoveryError}
            </p>
          ) : null}
        </BottomSheet>
      ) : null}
      {editing ? (
        <BottomSheet
          title={
            editing.kind === 'pane'
              ? t('agents.renameTabTitle')
              : t('agents.renameWorkspaceTitle')
          }
          onClose={() => !busy && setEditing(undefined)}
          footer={
            <button
              className="primary"
              disabled={busy || !editing.value.trim()}
              onClick={() => void rename()}
            >
              {busy ? t('thread.rename.saving') : t('common.save')}
            </button>
          }
        >
          <input
            className="rename-input"
            autoFocus
            placeholder={t('agents.renamePlaceholder')}
            value={editing.value}
            onChange={(event) =>
              setEditing({ ...editing, value: event.target.value })
            }
          />
        </BottomSheet>
      ) : null}
      {closing ? (
        <BottomSheet
          title={t('agents.closeTitle')}
          onClose={() => !busy && setClosing(undefined)}
          footer={
            <button
              className="danger"
              disabled={busy}
              onClick={() => void close()}
            >
              {closing.kind === 'pane'
                ? t('agents.closeTabAction')
                : t('agents.closeWorkspaceAction')}
            </button>
          }
        >
          <p>
            {closing.kind === 'pane'
              ? t('agents.closeTabDescription')
              : t('agents.closeWorkspaceDescription')}
          </p>
        </BottomSheet>
      ) : null}
      {agentWorkspace ? (
        <BottomSheet
          title={t('agents.newAgentTab')}
          onClose={() => !busy && setPicker(undefined)}
        >
          <AgentKinds
            disabled={busy}
            installed={installed}
            defaultKind={defaultKind}
            onSelect={(kind) => void start(agentWorkspace, kind)}
          />
        </BottomSheet>
      ) : null}
      {activePicker && !agentWorkspace ? (
        <BottomSheet
          title={t('agents.newWorkspace')}
          onClose={() => !busy && setPicker(undefined)}
          footer={
            <button
              className="primary"
              disabled={busy || waitingForWorkspaceAgent}
              onClick={() => void createWorkspace()}
            >
              {busy ? <LoaderCircle className="spinner" size={16} /> : null}
              {t('agents.createWorkspace')}
            </button>
          }
        >
          <input
            className="rename-input"
            autoFocus
            placeholder={t('agents.workspaceLabelPlaceholder')}
            value={workspaceLabel}
            onChange={(event) => setWorkspaceLabel(event.target.value)}
          />
          <fieldset className="agent-kind-fieldset">
            <legend>{t('agents.optionalAgent')}</legend>
            <button
              className={!workspaceKind ? 'selected' : ''}
              onClick={() => setWorkspaceChoice(undefined)}
            >
              {t('agents.noAgent')}
            </button>
            <AgentKinds
              disabled={busy}
              installed={installed}
              defaultKind={defaultKind}
              selected={workspaceKind ?? null}
              onSelect={setWorkspaceChoice}
            />
          </fieldset>
        </BottomSheet>
      ) : null}
    </Context.Provider>
  )
}

function AgentKinds({
  disabled,
  installed,
  defaultKind,
  selected,
  onSelect,
}: {
  disabled: boolean
  installed?: readonly HerdrAgentKind[]
  defaultKind?: HerdrAgentKind
  selected?: HerdrAgentKind | null
  onSelect(kind: HerdrAgentKind): void
}) {
  const t = useT()
  if (!installed) return <p role="status">{t('common.loading')}</p>
  const inline = selected !== undefined
  if (!installed.length)
    return inline ? null : <p className="empty">{t('agents.noneInstalled')}</p>
  const buttons = kindsFor(installed, defaultKind).map((kind) => (
    <button
      className={inline ? (selected === kind ? 'selected' : '') : 'sheet-row'}
      aria-pressed={inline ? selected === kind : undefined}
      disabled={disabled}
      key={kind}
      onClick={() => onSelect(kind)}
    >
      <span>{t(`agents.kind.${kind}`)}</span>
      {!inline && kind === defaultKind ? (
        <small className="sheet-row-note">{t('agents.defaultAgent')}</small>
      ) : null}
    </button>
  ))
  return inline ? <>{buttons}</> : <div className="sheet-list">{buttons}</div>
}
