// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { archivedChat } from './archiveFixtures'
import { type DesktopHerdrState } from './HerdrProvider'
import { HerdrArchive } from './HerdrArchive'

const hooks = vi.hoisted(() => ({ useHerdr: vi.fn() }))
vi.mock('./HerdrProvider', () => hooks)

const api = { reopenHerdrArchive: vi.fn(), removeHerdrArchive: vi.fn() }
const refreshArchive = vi.fn()
const connected: DesktopHerdrState = {
  desktopOnline: true,
  online: true,
  supported: true,
  mutedWorkspaces: [],
}

function mockDesktop(
  state: DesktopHerdrState,
  selectedComputer = state.computerId,
) {
  hooks.useHerdr.mockReturnValue({
    byDesktop: { desktop: state },
    computerFor: () => selectedComputer,
    apiFor: () => api,
    refreshArchive,
  })
}

function CurrentPath() {
  const { pathname, search } = useLocation()
  return (
    <output>
      {pathname}
      {search}
    </output>
  )
}

function Harness() {
  return (
    <MemoryRouter initialEntries={['/d/desktop/agents']}>
      <HerdrArchive desktopId="desktop" />
      <CurrentPath />
    </MemoryRouter>
  )
}

beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)

it('silently omits the archive entry for a desktop without the route', () => {
  mockDesktop({ ...connected, archive: null })
  render(<Harness />)
  expect(screen.queryByRole('button')).toBeNull()
})

it('groups archived chats and navigates to the returned pane on the same computer', async () => {
  mockDesktop({
    ...connected,
    computerId: '0123456789abcdef',
    archive: [archivedChat],
  })
  api.reopenHerdrArchive.mockResolvedValue({ ok: true, pane_id: 'replacement' })
  render(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: /archived.*1/i }))
  expect(
    screen.getByRole('heading', { name: archivedChat.workspace }),
  ).toBeTruthy()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /reopen/i }))
  })
  expect(screen.getByRole('status').textContent).toBe(
    '/d/desktop/agents/replacement?computer=0123456789abcdef',
  )
  expect(api.reopenHerdrArchive).toHaveBeenCalledWith(archivedChat.id)
  expect(refreshArchive).toHaveBeenCalledWith('desktop')
})

it('does not navigate when the selected computer changes during recovery', async () => {
  let finish!: (result: { ok: boolean; pane_id: string }) => void
  api.reopenHerdrArchive.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const state = {
    ...connected,
    computerId: '0123456789abcdef',
    archive: [archivedChat],
  }
  mockDesktop(state)
  const { rerender } = render(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: /archived.*1/i }))
  fireEvent.click(screen.getByRole('button', { name: /reopen/i }))
  mockDesktop(state, 'different')
  rerender(<Harness />)
  await act(async () => finish({ ok: true, pane_id: 'replacement' }))
  expect(screen.getByText('/d/desktop/agents')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps unsupported agent failures visible without leaving the archive', async () => {
  mockDesktop({ ...connected, archive: [archivedChat] })
  api.reopenHerdrArchive.mockRejectedValue(
    Object.assign(new Error('server detail'), { code: 'unsupported_agent' }),
  )
  render(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: /archived.*1/i }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /reopen/i }))
  })
  expect(screen.getByRole('alert').textContent).toMatch(
    /cannot be archived or reopened/i,
  )
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('/d/desktop/agents')
})

it('does not permit a second recovery when the sheet is dismissed during a write', async () => {
  mockDesktop({ ...connected, archive: [archivedChat] })
  let finish!: (result: { ok: boolean; pane_id: string }) => void
  api.reopenHerdrArchive.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  render(<Harness />)
  const entry = screen.getByRole('button', {
    name: /archived.*1/i,
  }) as HTMLButtonElement
  fireEvent.click(entry)
  fireEvent.click(screen.getByRole('button', { name: /reopen/i }))
  fireEvent.click(
    screen.getByRole('button', { name: /^(close|common.close)$/i }),
  )
  const backdrop = screen.getByRole('dialog').parentElement!
  fireEvent.animationEnd(backdrop)
  expect(entry.disabled).toBe(true)
  fireEvent.click(entry)
  expect(api.reopenHerdrArchive).toHaveBeenCalledTimes(1)
  await act(async () => finish({ ok: true, pane_id: 'replacement' }))
  expect(entry.disabled).toBe(false)
  expect(screen.getByRole('status').textContent).toBe('/d/desktop/agents')
})
