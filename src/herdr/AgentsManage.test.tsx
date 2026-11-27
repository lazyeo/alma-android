// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../i18n'
import type { AlmaApi } from '../relay/almaApi'
import { archivedChat } from './archiveFixtures'
import { AgentsManageProvider, useAgentsManage } from './AgentsManage'
import { HerdrProvider } from './HerdrProvider'
import type { AgentPaneModel, AgentWorkspaceModel } from './model'

const pane: AgentPaneModel = {
  id: 'pane-1',
  workspaceId: 'workspace-1',
  tabId: 'tab-1',
  agent: 'claude',
  status: 'idle',
  title: 'Implementation',
  cwd: '/repo',
}
const workspace: AgentWorkspaceModel = {
  id: 'workspace-1',
  label: 'Mobile',
  panes: [pane],
}

function Harness({
  action,
}: {
  action: 'pane' | 'workspace' | 'new-agent' | 'new-workspace'
}) {
  const manage = useAgentsManage()
  return (
    <button
      onClick={() => {
        if (action === 'pane') manage.openPane(pane)
        else if (action === 'workspace') manage.openWorkspace(workspace)
        else if (action === 'new-workspace') manage.openNewWorkspace()
        else manage.openNewAgentTab(workspace)
      }}
    >
      Open actions
    </button>
  )
}

function renderManage<T extends Partial<AlmaApi>>(
  api: T,
  action: 'pane' | 'workspace' | 'new-agent' | 'new-workspace',
  path = '/',
) {
  const fullApi = {
    getHerdrInfo: vi.fn(async () => ({ online: true })),
    getHerdrMutes: vi.fn(async () => ({ workspaces: [] })),
    listHerdrComputers: vi.fn(async () => ({ status: 'unsupported' as const })),
    getDefaultHerdrAgent: vi.fn(async () => undefined),
    getInstalledHerdrAgents: vi.fn(
      async () => ['claude', 'codex', 'pi'] as const,
    ),
    forHerdrComputer(this: AlmaApi) {
      return this
    },
    openJsonSocket: vi.fn(() => ({
      opened: Promise.resolve(),
      close: vi.fn(),
      onClose: vi.fn(),
    })),
    ...api,
  }
  const view = (desktopApi: Partial<AlmaApi>) => (
    <LanguageProvider>
      <MemoryRouter initialEntries={[path]}>
        <HerdrProvider
          desktops={[
            {
              id: 'desktop',
              name: 'Mac',
              online: true,
              api: desktopApi as AlmaApi,
            },
          ]}
          notificationSettings={{} as never}
        >
          <Routes>
            <Route
              path="/d/:desktopId/agents/:paneId"
              element={<ManagedActions action={action} />}
            />
            <Route path="*" element={<ManagedActions action={action} />} />
          </Routes>
        </HerdrProvider>
      </MemoryRouter>
    </LanguageProvider>
  )
  const { rerender } = render(view(fullApi))
  return {
    ...fullApi,
    replaceApi: (next: Partial<AlmaApi>) =>
      rerender(view({ ...fullApi, ...next })),
  }
}

function ManagedActions({ action }: Parameters<typeof Harness>[0]) {
  const location = useLocation()
  return (
    <AgentsManageProvider desktopId="desktop">
      <Harness action={action} />
      <output>{location.pathname}</output>
    </AgentsManageProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Herdr management sheets', () => {
  it('renames a tab with the entered label', async () => {
    const api = renderManage(
      { herdrRenameTab: vi.fn(async () => undefined) },
      'pane',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rename tab' }))
    fireEvent.change(screen.getByDisplayValue('Implementation'), {
      target: { value: 'Review' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.herdrRenameTab).toHaveBeenCalledWith('tab-1', 'Review'),
    )
  })

  it('requires confirmation before closing a workspace', async () => {
    const api = renderManage(
      { herdrCloseWorkspace: vi.fn(async () => undefined) },
      'workspace',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close workspace' }))
    expect(api.herdrCloseWorkspace).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close workspace' }))
    await waitFor(() =>
      expect(api.herdrCloseWorkspace).toHaveBeenCalledWith('workspace-1'),
    )
  })

  it('opens the agent kind picker directly for a workspace', async () => {
    renderManage({}, 'new-agent')
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    expect(screen.getByRole('heading', { name: 'New agent tab' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Claude' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Codex' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pi' })).toBeTruthy()
  })

  it('creates a tab before starting the selected agent', async () => {
    const api = renderManage(
      {
        herdrCreateTab: vi.fn(async () => ({ pane_id: 'pane-new' })),
        herdrStartAgent: vi.fn(async () => undefined),
      },
      'workspace',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    fireEvent.click(screen.getByRole('button', { name: 'New agent tab' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Codex' }))
    await waitFor(() =>
      expect(api.herdrCreateTab).toHaveBeenCalledWith('workspace-1', '/repo'),
    )
    expect(api.herdrStartAgent).toHaveBeenCalledWith('codex', 'pane-new')
    expect(
      vi.mocked(api.herdrCreateTab).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(api.herdrStartAgent).mock.invocationCallOrder[0])
  })

  it('preselects the desktop default agent for a new workspace', async () => {
    const api = renderManage(
      { getDefaultHerdrAgent: vi.fn(async () => 'codex' as const) },
      'new-workspace',
    )
    await waitFor(() => expect(api.getDefaultHerdrAgent).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    expect(
      (await screen.findByRole('button', { name: 'Codex' })).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true')
    expect(
      screen.getByRole('button', { name: 'No agent' }).className,
    ).not.toContain('selected')
  })

  it('keeps no agent preselected when the desktop default is unknown', async () => {
    const api = renderManage({}, 'new-workspace')
    await waitFor(() => expect(api.getDefaultHerdrAgent).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    expect(
      screen.getByRole('button', { name: 'No agent' }).className,
    ).toContain('selected')
    await screen.findByRole('button', { name: 'Claude' })
    for (const name of ['Claude', 'Codex', 'Pi'])
      expect(
        screen.getByRole('button', { name }).getAttribute('aria-pressed'),
      ).toBe('false')
  })

  it('lists the desktop default first in the new tab picker', async () => {
    const api = renderManage(
      { getDefaultHerdrAgent: vi.fn(async () => 'pi' as const) },
      'new-agent',
    )
    await waitFor(() => expect(api.getDefaultHerdrAgent).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    await screen.findByRole('button', { name: 'Claude' })
    const rows = screen
      .getAllByRole('button')
      .filter((button) => button.classList.contains('sheet-row'))
      .map((button) => button.textContent)
    expect(rows).toEqual(['PiDesktop default', 'Claude', 'Codex'])
  })

  it('keeps the plain tab picker when the desktop default cannot be read', async () => {
    const api = renderManage(
      { getDefaultHerdrAgent: vi.fn(async () => undefined) },
      'new-agent',
    )
    await waitFor(() => expect(api.getDefaultHerdrAgent).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    await screen.findByRole('button', { name: 'Claude' })
    const rows = screen
      .getAllByRole('button')
      .filter((button) => button.classList.contains('sheet-row'))
      .map((button) => button.textContent)
    expect(rows).toEqual(['Claude', 'Codex', 'Pi'])
  })

  it('waits for installs and refreshes them when the tab picker reopens', async () => {
    const api = renderManage(
      {
        getInstalledHerdrAgents: vi
          .fn()
          .mockResolvedValueOnce(['claude'])
          .mockResolvedValueOnce(['pi']),
      },
      'new-agent',
    )
    expect(api.getInstalledHerdrAgents).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull()
    await screen.findByRole('button', { name: 'Claude' })
    expect(screen.queryByRole('button', { name: 'Pi' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    expect(screen.queryByRole('button', { name: 'Claude' })).toBeNull()
    await screen.findByRole('button', { name: 'Pi' })
    expect(api.getInstalledHerdrAgents).toHaveBeenCalledTimes(2)
  })

  it('discards a pending picker when the active desktop API changes', async () => {
    let resolveOld!: (kinds: readonly ['claude']) => void
    const api = renderManage(
      {
        getInstalledHerdrAgents: vi.fn(
          () =>
            new Promise<readonly ['claude']>((resolve) => {
              resolveOld = resolve
            }),
        ),
      },
      'new-agent',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    expect(screen.getByText('Loading…').getAttribute('role')).toBe('status')

    api.replaceApi({
      getInstalledHerdrAgents: vi.fn(async () => ['pi'] as const),
    })
    expect(screen.queryByRole('dialog', { name: 'New agent tab' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    await screen.findByRole('button', { name: 'Pi' })
    await act(async () => resolveOld(['claude']))
    expect(screen.queryByRole('button', { name: 'Claude' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pi' })).toBeTruthy()
  })

  it('shows an empty state when no supported agent is installed', async () => {
    renderManage(
      { getInstalledHerdrAgents: vi.fn(async () => []) },
      'new-agent',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    await screen.findByText('No supported agent is installed on this computer.')
    expect(screen.queryByRole('button', { name: 'Claude' })).toBeNull()
  })

  it('creates an explicitly agent-free workspace while discovery is pending', async () => {
    const api = renderManage(
      {
        getDefaultHerdrAgent: vi.fn(async () => 'claude' as const),
        getInstalledHerdrAgents: vi.fn(() => new Promise<never>(() => {})),
        herdrCreateWorkspace: vi.fn(async () => ({ pane_id: 'pane-new' })),
        herdrStartAgent: vi.fn(),
      },
      'new-workspace',
    )
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    const create = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Create workspace',
    })
    expect(create.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'No agent' }))
    expect(create.disabled).toBe(false)
    fireEvent.click(create)
    await waitFor(() => expect(api.herdrCreateWorkspace).toHaveBeenCalled())
    expect(api.herdrStartAgent).not.toHaveBeenCalled()
  })

  it('creates a workspace without starting an uninstalled desktop default', async () => {
    const api = renderManage(
      {
        getDefaultHerdrAgent: vi.fn(async () => 'codex' as const),
        getInstalledHerdrAgents: vi.fn(async () => ['claude'] as const),
        herdrCreateWorkspace: vi.fn(async () => ({ pane_id: 'pane-new' })),
        herdrStartAgent: vi.fn(),
      },
      'new-workspace',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open actions' }))
    await screen.findByRole('button', { name: 'Claude' })
    expect(screen.queryByRole('button', { name: 'Codex' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }))
    await waitFor(() => expect(api.herdrCreateWorkspace).toHaveBeenCalled())
    expect(api.herdrStartAgent).not.toHaveBeenCalled()
  })
})

it('confirms archiving because it closes the tab', async () => {
  const archiveHerdrPane = vi.fn(async () => ({ chat: archivedChat }))
  renderManage(
    { archiveHerdrPane, getHerdrArchive: vi.fn(async () => [archivedChat]) },
    'pane',
  )
  fireEvent.click(screen.getByText('Open actions'))
  fireEvent.click(await screen.findByRole('button', { name: /archive/i }))
  expect(archiveHerdrPane).not.toHaveBeenCalled()
  expect(screen.getByText(/closes the entire tab/i)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /archive/i }))
  await waitFor(() => expect(archiveHerdrPane).toHaveBeenCalledWith('pane-1'))
})

it('only exposes manual sleep once the desktop supports it', async () => {
  const sleepHerdrPane = vi.fn(async () => ({ ok: true as const }))
  renderManage(
    { sleepHerdrPane, getHerdrSleeping: vi.fn(async () => []) },
    'pane',
  )
  fireEvent.click(screen.getByText('Open actions'))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Put agent to sleep' }),
  )
  await waitFor(() => expect(sleepHerdrPane).toHaveBeenCalledWith('pane-1'))
})

it('returns to the agents list after archiving the pane already on screen', async () => {
  renderManage(
    {
      archiveHerdrPane: vi.fn(async () => ({ chat: archivedChat })),
      getHerdrArchive: vi.fn(async () => [archivedChat]),
    },
    'pane',
    '/d/desktop/agents/pane-1',
  )
  fireEvent.click(screen.getByText('Open actions'))
  fireEvent.click(await screen.findByRole('button', { name: 'Archive chat' }))
  fireEvent.click(screen.getByRole('button', { name: 'Archive chat' }))
  expect(await screen.findByText('/d/desktop/agents')).toBeTruthy()
})
