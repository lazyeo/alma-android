// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { StrictMode, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HerdrRewindSheet } from './HerdrRewindSheet'
import type {
  RewindMode,
  RewindPoint,
  RewindPreview,
  RewindResult,
} from './rewind'

vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({
    children,
    footer,
  }: {
    children: ReactNode
    footer?: ReactNode
  }) => (
    <>
      {children}
      {footer}
    </>
  ),
}))
vi.mock('../haptics', () => ({ haptic: vi.fn() }))
// Keys render as text, with any parameters appended, so tests read the key.
vi.mock('../i18n', () => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
  return { useLanguage: () => ({ t, locale: 'en' }) }
})

const point = (overrides: Partial<RewindPoint> = {}): RewindPoint => ({
  id: 'item-2',
  text: 'Rename the helper',
  time: '2026-01-02T03:04:05Z',
  code: true,
  modes: ['both', 'conversation', 'code'],
  ...overrides,
})

const result: RewindResult = {
  text: 'Rename the helper',
  images: [],
  conversation: true,
  code: true,
  files: 2,
}

function renderSheet(
  props: Partial<Parameters<typeof HerdrRewindSheet>[0]> = {},
) {
  const handlers = {
    loadPreview: vi.fn(async (): Promise<RewindPreview> => ({
      files: 7,
      insertions: 12,
      deletions: 3,
      paths: ['src/a.ts', 'src/b.ts', 'c.ts', 'd.ts', 'e.ts'],
    })),
    rewind: vi.fn(async (_mode: RewindMode) => result),
    onStop: vi.fn(),
    onClose: vi.fn(),
    onDone: vi.fn(),
    onFailure: vi.fn(),
  }
  render(
    <HerdrRewindSheet
      point={point()}
      working={false}
      {...handlers}
      {...props}
    />,
  )
  return { ...handlers, ...props }
}

const confirmButton = () =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: /agents\.rewind\.sheet\.(confirm|running)/,
  })

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('HerdrRewindSheet', () => {
  it('picks both by default', () => {
    renderSheet()
    expect(
      screen
        .getByRole('button', { name: 'agents.rewind.mode.both' })
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('offers only the point’s modes', () => {
    renderSheet({ point: point({ modes: ['conversation', 'code'] }) })
    const chips = [
      ...screen
        .getByRole('group', { name: 'agents.rewind.sheet.modes' })
        .querySelectorAll('button'),
    ]
    expect(chips.map((chip) => chip.textContent)).toEqual([
      'agents.rewind.mode.conversation',
      'agents.rewind.mode.code',
    ])
    // Without `both` the first offered mode is chosen, and it leaves code
    // alone, so no preview shows.
    expect(chips[0].getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText(/previewFiles/)).toBeNull()
  })

  it('shows the files a code rewind would restore', async () => {
    const { loadPreview } = renderSheet()
    expect(
      await screen.findByText('agents.rewind.sheet.previewFiles {"count":7}'),
    ).toBeTruthy()
    expect(loadPreview).toHaveBeenCalledWith('item-2')
    expect(screen.getByText('+12')).toBeTruthy()
    expect(screen.getByText('−3')).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(
      screen.getByText('agents.rewind.sheet.previewMore {"count":2}'),
    ).toBeTruthy()
    // Switching to the other code mode reuses the answer.
    fireEvent.click(
      screen.getByRole('button', { name: 'agents.rewind.mode.code' }),
    )
    expect(loadPreview).toHaveBeenCalledTimes(1)
    expect(screen.getByText('agents.rewind.sheet.explainCode')).toBeTruthy()
  })

  it('says files won’t change when the preview has no snapshot', async () => {
    renderSheet({ loadPreview: vi.fn(async () => null) })
    expect(
      await screen.findByText('agents.rewind.sheet.previewNone'),
    ).toBeTruthy()
  })

  it('skips the preview for a point without a snapshot', () => {
    const loadPreview = vi.fn(async () => null)
    renderSheet({
      point: point({ code: false, modes: ['conversation'] }),
      loadPreview,
    })
    expect(loadPreview).not.toHaveBeenCalled()
    expect(screen.queryByText('agents.rewind.sheet.previewNone')).toBeNull()
  })

  it('labels agy’s conversation-only rewind and promises no code', () => {
    const loadPreview = vi.fn(async () => null)
    renderSheet({
      agent: 'agy',
      point: point({ code: false, modes: ['both'] }),
      loadPreview,
    })
    expect(
      screen
        .getByRole('button', {
          name: 'agents.rewind.mode.agyConversation',
        })
        .getAttribute('aria-pressed'),
    ).toBe('true')
    expect(screen.getByText('agents.rewind.mode.agyNote')).toBeTruthy()
    expect(loadPreview).not.toHaveBeenCalled()
  })

  it('blocks the rewind while the agent works and offers stop', () => {
    const { onStop, rewind } = renderSheet({ working: true })
    expect(confirmButton().disabled).toBe(true)
    expect(screen.getByText('agents.rewind.error.agentBusy')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'agents.stop' }))
    expect(onStop).toHaveBeenCalledTimes(1)
    fireEvent.click(confirmButton())
    expect(rewind).not.toHaveBeenCalled()
  })

  it('disables every control while rewinding and sends once', async () => {
    let finish!: (value: RewindResult) => void
    const rewind = vi.fn(
      () => new Promise<RewindResult>((resolve) => (finish = resolve)),
    )
    const { onDone } = renderSheet({ rewind })
    fireEvent.click(
      screen.getByRole('button', { name: 'agents.rewind.mode.conversation' }),
    )
    // A double tap lands before React re-renders the disabled button.
    act(() => {
      confirmButton().click()
      confirmButton().click()
    })
    expect(rewind).toHaveBeenCalledTimes(1)
    expect(rewind).toHaveBeenCalledWith('conversation')
    expect(confirmButton().disabled).toBe(true)
    expect(confirmButton().textContent).toContain('agents.rewind.sheet.running')
    for (const chip of screen
      .getByRole('group', { name: 'agents.rewind.sheet.modes' })
      .querySelectorAll('button'))
      expect(chip.disabled).toBe(true)
    await act(async () => finish(result))
    expect(onDone).toHaveBeenCalledWith(result)
  })

  it('shows a failure in plain words and keeps the sheet open', async () => {
    const rewind = vi.fn(async () => {
      throw Object.assign(new Error('fork exited'), { code: 'rewind_failed' })
    })
    const { onFailure, onDone, onClose } = renderSheet({ rewind })
    fireEvent.click(confirmButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('agents.rewind.error.failed')
    expect(alert.textContent).toContain('fork exited')
    expect(onFailure).toHaveBeenCalledWith(
      expect.objectContaining({ followUp: 'none' }),
    )
    expect(onDone).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(confirmButton().disabled).toBe(false))
  })

  it('offers stop when the desktop answers that the agent is busy', async () => {
    renderSheet({
      rewind: vi.fn(async () => {
        throw Object.assign(new Error('busy'), { code: 'agent_busy' })
      }),
    })
    fireEvent.click(confirmButton())
    expect((await screen.findByRole('alert')).textContent).toContain(
      'agents.rewind.error.agentBusy',
    )
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'agents.stop' })
        .disabled,
    ).toBe(false)
  })

  it('keeps confirm off after a failure another try cannot fix', async () => {
    renderSheet({
      rewind: vi.fn(async () => {
        throw Object.assign(new Error('gone'), { code: 'message_not_found' })
      }),
    })
    fireEvent.click(confirmButton())
    expect((await screen.findByRole('alert')).textContent).toContain(
      'agents.rewind.error.messageNotFound',
    )
    expect(confirmButton().disabled).toBe(true)
  })

  it('still shows the preview and failures under StrictMode', async () => {
    const rewind = vi.fn(async () => {
      throw Object.assign(new Error('fork exited'), { code: 'rewind_failed' })
    })
    render(
      <StrictMode>
        <HerdrRewindSheet
          point={point()}
          working={false}
          loadPreview={async () => ({
            files: 1,
            insertions: 1,
            deletions: 0,
            paths: ['a.ts'],
          })}
          rewind={rewind}
          onStop={vi.fn()}
          onClose={vi.fn()}
          onDone={vi.fn()}
        />
      </StrictMode>,
    )
    expect(
      await screen.findByText('agents.rewind.sheet.previewFiles {"count":1}'),
    ).toBeTruthy()
    fireEvent.click(confirmButton())
    expect((await screen.findByRole('alert')).textContent).toContain(
      'agents.rewind.error.failed',
    )
    await waitFor(() => expect(confirmButton().disabled).toBe(false))
  })
})
