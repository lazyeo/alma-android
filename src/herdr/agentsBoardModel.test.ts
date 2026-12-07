// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'

const values = new Map<string, string>()
const storage = {
  clear: () => values.clear(),
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
  key: (index: number) => [...values.keys()][index] ?? null,
  get length() {
    return values.size
  },
}
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: storage,
})
import type { AgentWorkspaceModel } from './model'
import {
  agentsViewModeStorageKey,
  buildWorkspaceSwitcher,
  groupPanesByTime,
  loadAgentsViewMode,
  loadSelectedWorkspace,
  rememberLastViewedPane,
  reconcileSelectedWorkspace,
  resolveLastViewedPane,
  resolveSelectedWorkspace,
  saveAgentsViewMode,
  saveSelectedWorkspace,
  selectedWorkspaceStorageKey,
} from './agentsBoardModel'

const workspaces: AgentWorkspaceModel[] = [
  {
    id: 'quiet',
    label: 'Quiet',
    panes: [
      {
        id: 'idle',
        workspaceId: 'quiet',
        agent: 'claude',
        status: 'idle',
        title: 'Idle',
      },
    ],
  },
  {
    id: 'working',
    label: 'Working',
    panes: [
      {
        id: 'work-1',
        workspaceId: 'working',
        agent: 'codex',
        status: 'working',
        title: 'Work one',
      },
      {
        id: 'work-2',
        workspaceId: 'working',
        agent: 'claude',
        status: 'working',
        title: 'Work two',
      },
    ],
  },
  {
    id: 'blocked',
    label: 'Blocked',
    panes: [
      {
        id: 'blocked-1',
        workspaceId: 'blocked',
        agent: 'claude',
        status: 'blocked',
        title: 'Needs approval',
      },
      {
        id: 'blocked-work',
        workspaceId: 'blocked',
        agent: 'codex',
        status: 'working',
        title: 'Still working',
      },
    ],
  },
]

describe('Agents board workspace switcher', () => {
  beforeEach(() => localStorage.clear())

  it('orders blocked then working workspaces and reports live counts', () => {
    expect(buildWorkspaceSwitcher(workspaces)).toEqual([
      expect.objectContaining({ id: 'blocked', blocked: 1, working: 1 }),
      expect.objectContaining({ id: 'working', blocked: 0, working: 2 }),
      expect.objectContaining({ id: 'quiet', blocked: 0, working: 0 }),
    ])
  })

  it('keeps the current selection across fresh Herdr workspace arrays', () => {
    expect(reconcileSelectedWorkspace(workspaces, 'working', 'blocked')).toBe(
      'working',
    )
    expect(
      reconcileSelectedWorkspace(
        workspaces.map((workspace) => ({
          ...workspace,
          panes: [...workspace.panes],
        })),
        'working',
        'blocked',
      ),
    ).toBe('working')
  })

  it('falls back only when the current workspace actually disappears', () => {
    expect(
      reconcileSelectedWorkspace(
        workspaces.filter((workspace) => workspace.id !== 'working'),
        'working',
        'quiet',
      ),
    ).toBe('quiet')
  })

  it('keeps a persisted workspace when present and falls back when removed', () => {
    saveSelectedWorkspace('desk', 'working')
    expect(loadSelectedWorkspace('desk')).toBe('working')
    expect(resolveSelectedWorkspace(workspaces, 'working')).toBe('working')
    expect(resolveSelectedWorkspace(workspaces, 'removed')).toBe('blocked')
    expect(resolveSelectedWorkspace([], 'removed')).toBeUndefined()
    expect(localStorage.getItem(selectedWorkspaceStorageKey('desk'))).toBe(
      'working',
    )
  })
})

describe('Agents view mode persistence', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to recent and stores recent or workspaces', () => {
    expect(loadAgentsViewMode()).toBe('recent')
    saveAgentsViewMode('workspaces')
    expect(loadAgentsViewMode()).toBe('workspaces')
    expect(localStorage.getItem(agentsViewModeStorageKey)).toBe('workspaces')
    saveAgentsViewMode('recent')
    expect(loadAgentsViewMode()).toBe('recent')
  })

  it('ignores the retired board/list setting', () => {
    localStorage.setItem('alma.agents.view-mode', 'board')
    expect(loadAgentsViewMode()).toBe('recent')
  })
})

describe('groupPanesByTime', () => {
  // Local noon, so "today" and day boundaries do not depend on the test TZ.
  const now = new Date(2026, 11, 8, 12, 0).getTime()
  const day = 86_400_000
  const pane = (id: string, lastChangedAt?: number) => ({
    id,
    workspaceId: id.startsWith('a') ? 'wa' : 'wb',
    agent: 'claude',
    status: 'idle',
    title: id,
    ...(lastChangedAt === undefined ? {} : { lastChangedAt }),
  })
  const timed: AgentWorkspaceModel[] = [
    {
      id: 'wa',
      label: 'Alpha',
      panes: [
        pane('a-old', now - 30 * day),
        pane('a-morning', new Date(2026, 11, 8, 0, 5).getTime()),
        pane('a-unknown'),
      ],
    },
    {
      id: 'wb',
      label: 'Beta',
      panes: [
        pane('b-yesterday', new Date(2026, 11, 7, 23, 50).getTime()),
        pane('b-now', now - 60_000),
        pane('b-week', new Date(2026, 11, 1, 0, 0).getTime()),
        pane('b-eight-days', new Date(2026, 10, 30, 23, 59).getTime()),
      ],
    },
  ]

  it('buckets panes into Today, Previous 7 Days and Earlier, newest first', () => {
    const groups = groupPanesByTime(timed, now)
    expect(
      groups.map((group) => [
        group.id,
        group.panes.map((entry) => entry.pane.id),
      ]),
    ).toEqual([
      ['today', ['b-now', 'a-morning']],
      ['previous7Days', ['b-yesterday', 'b-week']],
      ['earlier', ['b-eight-days', 'a-old', 'a-unknown']],
    ])
  })

  it('carries the workspace label so rows can name it', () => {
    const [today] = groupPanesByTime(timed, now)
    expect(today.panes.map((entry) => entry.workspaceLabel)).toEqual([
      'Beta',
      'Alpha',
    ])
  })

  it('treats a clock-skewed future time as today and omits empty groups', () => {
    const groups = groupPanesByTime(
      [{ id: 'wa', label: 'Alpha', panes: [pane('a-future', now + day)] }],
      now,
    )
    expect(groups.map((group) => group.id)).toEqual(['today'])
  })
})

describe('last viewed Agents pane', () => {
  beforeEach(() => localStorage.clear())

  it('uses a valid remembered pane, then the first blocked or working pane', () => {
    rememberLastViewedPane('desk', 'work-2')
    expect(resolveLastViewedPane('desk', workspaces)).toBe('work-2')

    rememberLastViewedPane('desk', 'removed')
    expect(resolveLastViewedPane('desk', workspaces)).toBe('blocked-1')
    expect(
      resolveLastViewedPane('desk', workspaces.slice(0, 1)),
    ).toBeUndefined()
  })
})
