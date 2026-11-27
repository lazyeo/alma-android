import {
  LayoutList,
  LoaderCircle,
  MonitorUp,
  PanelsTopLeft,
  Plus,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { desktopScreenPath } from '../desktopRoutes'
import { useT } from '../i18n'
import { ScopedRootHeader } from '../layout/ScopedRootHeader'
import {
  buildWorkspaceSwitcher,
  loadAgentsViewMode,
  loadSelectedWorkspace,
  reconcileSelectedWorkspace,
  saveAgentsViewMode,
  saveSelectedWorkspace,
  type AgentsViewMode,
} from './agentsBoardModel'
import { AgentsBoard, AgentsList } from './AgentsBoard'
import { AgentsSearch } from './AgentsSearch'
import { useHerdr, type DesktopHerdrState } from './HerdrProvider'
import { AgentsManageProvider, useAgentsManage } from './AgentsManage'
import { HerdrComputerSwitcher } from './HerdrComputerSwitcher'
import { HerdrArchive } from './HerdrArchive'
import { HerdrSetupActions } from './HerdrSetupActions'
import { herdrSetupAction } from './setup'

export function AgentsScreen() {
  const { desktopId = '' } = useParams()
  const decodedDesktopId = decodeURIComponent(desktopId)
  const computerId = useHerdr().computerFor(decodedDesktopId)
  return (
    <AgentsManageProvider
      key={JSON.stringify([decodedDesktopId, computerId])}
      desktopId={decodedDesktopId}
    >
      <AgentsScreenContent desktopId={decodedDesktopId} />
    </AgentsManageProvider>
  )
}

function AgentsScreenContent({
  desktopId: decodedDesktopId,
}: {
  desktopId: string
}) {
  const t = useT()
  const manage = useAgentsManage()
  const navigate = useNavigate()
  const { agents, apiFor, byDesktop, computerFor, retry, setWorkspaceMuted } =
    useHerdr()
  const desktopState = byDesktop[decodedDesktopId]
  const state =
    desktopState?.computerId === computerFor(decodedDesktopId)
      ? desktopState
      : undefined
  const workspaces = state ? agents(decodedDesktopId) : []
  const api = apiFor(decodedDesktopId)
  const [mode, setMode] = useState<AgentsViewMode>(loadAgentsViewMode)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>()
  const ordered = useMemo(
    () => buildWorkspaceSwitcher(workspaces),
    [workspaces],
  )

  useEffect(() => {
    setSelectedWorkspaceId((current) => {
      const selected = reconcileSelectedWorkspace(
        workspaces,
        current,
        loadSelectedWorkspace(decodedDesktopId),
      )
      if (selected && selected !== current)
        saveSelectedWorkspace(decodedDesktopId, selected)
      return selected
    })
  }, [decodedDesktopId, workspaces])

  const changeMode = () => {
    const next = mode === 'board' ? 'list' : 'board'
    setMode(next)
    saveAgentsViewMode(next)
  }
  const selectWorkspace = (workspaceId: string) => {
    setSelectedWorkspaceId(workspaceId)
    saveSelectedWorkspace(decodedDesktopId, workspaceId)
  }

  return (
    <section className="root-page agents-page">
      <ScopedRootHeader
        title={t('agents.title')}
        desktopTitle
        actions={
          <>
            <button
              className="header-icon-button"
              aria-label={t('agents.newWorkspace')}
              onClick={manage.openNewWorkspace}
            >
              <Plus size={19} />
            </button>
            <button
              className="header-icon-button"
              aria-label={
                mode === 'board'
                  ? t('agents.showListView')
                  : t('agents.showBoardView')
              }
              onClick={changeMode}
            >
              {mode === 'board' ? (
                <LayoutList size={19} />
              ) : (
                <PanelsTopLeft size={19} />
              )}
            </button>
            {state?.desktopOnline ? (
              <button
                className="header-icon-button"
                aria-label={t('agents.openRemoteDesktop')}
                onClick={() =>
                  navigate(desktopScreenPath(decodedDesktopId), {
                    state: {
                      screenOrigin: `/d/${encodeURIComponent(decodedDesktopId)}/agents`,
                    },
                  })
                }
              >
                <MonitorUp size={19} />
              </button>
            ) : null}
          </>
        }
      />
      <div className="page-body agents-page-body">
        <HerdrComputerSwitcher desktopId={decodedDesktopId} />
        <AgentsState
          state={state}
          desktopId={decodedDesktopId}
          onRetry={() => retry(decodedDesktopId)}
        />
        <AgentsSearch
          key={decodedDesktopId}
          api={
            herdrReady(state) && state?.computerId === api?.herdrComputer
              ? api
              : undefined
          }
          desktopId={decodedDesktopId}
          workspaces={workspaces}
        >
          {!herdrReady(state) ? null : mode === 'board' ? (
            <AgentsBoard
              desktopId={decodedDesktopId}
              workspaces={ordered}
              selectedWorkspaceId={selectedWorkspaceId}
              mutedWorkspaces={state?.mutedWorkspaces ?? []}
              onSelectWorkspace={selectWorkspace}
              onSetWorkspaceMuted={(workspaceId, muted) =>
                void setWorkspaceMuted(decodedDesktopId, workspaceId, muted)
              }
            />
          ) : (
            <AgentsList
              desktopId={decodedDesktopId}
              workspaces={workspaces}
              mutedWorkspaces={state?.mutedWorkspaces ?? []}
              onSetWorkspaceMuted={(workspaceId, muted) =>
                void setWorkspaceMuted(decodedDesktopId, workspaceId, muted)
              }
            />
          )}
        </AgentsSearch>
        <HerdrArchive desktopId={decodedDesktopId} />
      </div>
    </section>
  )
}

export function herdrReady(state?: DesktopHerdrState) {
  return Boolean(
    state?.desktopOnline && state.supported && state.online && !state.error,
  )
}

export function AgentsState({
  state,
  desktopId,
  onRetry,
}: {
  state?: DesktopHerdrState
  /** Enables install/start while Herdr is offline. */
  desktopId?: string
  onRetry(): void
}) {
  const t = useT()
  if (!state)
    return (
      <p className="empty agents-state" aria-live="polite">
        <LoaderCircle className="spinner" size={16} />
        {t('agents.connecting')}
      </p>
    )
  if (!state.desktopOnline)
    return <p className="empty agents-state">{t('agents.desktopOffline')}</p>
  if (!state.supported)
    return <p className="empty agents-state">{t('agents.unsupported')}</p>
  if (state.error || !state.online) {
    // A request error isn't "Herdr is off"; only offer setup for the latter.
    const setup = state.error ? undefined : state.setup
    const action = herdrSetupAction(setup)
    return (
      <div className="empty agents-state">
        <p>
          {action === 'install'
            ? t('agents.setup.missing')
            : action === 'start'
              ? t('agents.setup.stopped')
              : t('agents.unreachable')}
        </p>
        {desktopId && setup ? (
          <HerdrSetupActions desktopId={desktopId} setup={setup} />
        ) : null}
        <button className="quiet-text-button" onClick={onRetry}>
          {t('common.tryAgain')}
        </button>
      </div>
    )
  }
  return null
}
