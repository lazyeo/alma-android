import type { AgentPaneModel, AgentWorkspaceModel } from './model'

/**
 * `recent` lists every pane by last activity (Today, Previous 7 Days,
 * Earlier); `workspaces` is the per-workspace switcher with its actions.
 */
export type AgentsViewMode = 'recent' | 'workspaces'

export interface WorkspaceSwitcherItem extends AgentWorkspaceModel {
  blocked: number
  working: number
}

// A new key: the retired `alma.agents.view-mode` stored board/list, and the
// new default should reach everyone who never picked a grouping themselves.
export const agentsViewModeStorageKey = 'alma.agents.grouping'
const selectedWorkspacePrefix = 'alma.agents.selected-workspace.'
const lastViewedPanePrefix = 'alma.agents.last-viewed-pane.'

const safeStorage = () => {
  try {
    return localStorage
  } catch {
    return undefined
  }
}

export const selectedWorkspaceStorageKey = (desktopId: string) =>
  `${selectedWorkspacePrefix}${desktopId}`

const lastViewedPaneStorageKey = (desktopId: string) =>
  `${lastViewedPanePrefix}${desktopId}`

export function buildWorkspaceSwitcher(
  workspaces: AgentWorkspaceModel[],
): WorkspaceSwitcherItem[] {
  return workspaces
    .map((workspace) => ({
      ...workspace,
      blocked: workspace.panes.filter((pane) => pane.status === 'blocked')
        .length,
      working: workspace.panes.filter((pane) => pane.status === 'working')
        .length,
    }))
    .sort(
      (a, b) =>
        Number(b.blocked > 0) - Number(a.blocked > 0) ||
        b.blocked - a.blocked ||
        Number(b.working > 0) - Number(a.working > 0) ||
        b.working - a.working,
    )
}

export function reconcileSelectedWorkspace(
  workspaces: AgentWorkspaceModel[],
  currentId?: string,
  fallbackId?: string | null,
) {
  if (currentId && workspaces.some((workspace) => workspace.id === currentId))
    return currentId
  return resolveSelectedWorkspace(workspaces, fallbackId)
}

export function resolveSelectedWorkspace(
  workspaces: AgentWorkspaceModel[],
  selectedId?: string | null,
) {
  const ordered = buildWorkspaceSwitcher(workspaces)
  if (selectedId && ordered.some((workspace) => workspace.id === selectedId))
    return selectedId
  return ordered[0]?.id
}

export function loadSelectedWorkspace(desktopId: string) {
  return safeStorage()?.getItem(selectedWorkspaceStorageKey(desktopId)) ?? null
}

export function saveSelectedWorkspace(desktopId: string, workspaceId: string) {
  safeStorage()?.setItem(selectedWorkspaceStorageKey(desktopId), workspaceId)
}

export function loadAgentsViewMode(): AgentsViewMode {
  return safeStorage()?.getItem(agentsViewModeStorageKey) === 'workspaces'
    ? 'workspaces'
    : 'recent'
}

export function saveAgentsViewMode(mode: AgentsViewMode) {
  safeStorage()?.setItem(agentsViewModeStorageKey, mode)
}

export function rememberLastViewedPane(desktopId: string, paneId: string) {
  safeStorage()?.setItem(lastViewedPaneStorageKey(desktopId), paneId)
}

const preferredActivePane = (workspaces: AgentWorkspaceModel[]) => {
  const panes = buildWorkspaceSwitcher(workspaces).flatMap(
    (workspace) => workspace.panes,
  )
  return (
    panes.find((pane) => pane.status === 'blocked') ??
    panes.find((pane) => pane.status === 'working')
  )
}

export function resolveLastViewedPane(
  desktopId: string,
  workspaces: AgentWorkspaceModel[],
): string | undefined {
  const remembered = safeStorage()?.getItem(lastViewedPaneStorageKey(desktopId))
  if (
    remembered &&
    workspaces.some((workspace) =>
      workspace.panes.some((pane) => pane.id === remembered),
    )
  )
    return remembered
  return preferredActivePane(workspaces)?.id
}

export function paneLastChanged(pane: AgentPaneModel) {
  return pane.lastChangedAt
}

export type TimeGroupId = 'today' | 'previous7Days' | 'earlier'

export interface TimeGroupEntry {
  pane: AgentPaneModel
  workspaceLabel: string
}

export interface TimeGroup {
  id: TimeGroupId
  panes: TimeGroupEntry[]
}

/**
 * Groups every pane by its last activity in local days. Panes without a
 * timestamp (older desktops) go to Earlier rather than claiming Today.
 */
export function groupPanesByTime(
  workspaces: AgentWorkspaceModel[],
  now: number,
): TimeGroup[] {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const weekStart = new Date(today)
  weekStart.setDate(today.getDate() - 7)
  const groupOf = (time?: number): TimeGroupId =>
    time === undefined
      ? 'earlier'
      : time >= today.getTime()
        ? 'today'
        : time >= weekStart.getTime()
          ? 'previous7Days'
          : 'earlier'
  const entries = workspaces
    .flatMap((workspace) =>
      workspace.panes.map((pane) => ({
        pane,
        workspaceLabel: workspace.label,
      })),
    )
    .sort((a, b) => (b.pane.lastChangedAt ?? 0) - (a.pane.lastChangedAt ?? 0))
  return (['today', 'previous7Days', 'earlier'] as const)
    .map((id) => ({
      id,
      panes: entries.filter(
        (entry) => groupOf(entry.pane.lastChangedAt) === id,
      ),
    }))
    .filter((group) => group.panes.length)
}
