import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n'
import {
  messageQuoteAction,
  messageTextActions,
  threadMessageActions,
} from './threadMessageActions'

const mocks = vi.hoisted(() => ({ haptic: vi.fn() }))
vi.mock('../haptics', () => ({ haptic: mocks.haptic }))

beforeEach(() => mocks.haptic.mockReset())

type Overrides = Partial<Parameters<typeof threadMessageActions>[0]>

function build(overrides: Overrides = {}) {
  const handlers = {
    onCopy: vi.fn(),
    onSelectText: vi.fn(),
    onQuote: vi.fn(),
    onMention: vi.fn(),
    onEditResend: vi.fn(),
    onRetry: vi.fn(),
    onBranch: vi.fn(),
    onShare: vi.fn(),
    onDelete: vi.fn(),
  }
  const actions = threadMessageActions({
    t,
    hasText: true,
    isUser: false,
    retry: undefined,
    ...handlers,
    ...overrides,
  })
  return { actions, handlers }
}

describe('threadMessageActions', () => {
  it('offers quote, mention, copy and select for an assistant reply with text', () => {
    const { actions } = build()
    expect(actions.map((a) => a.id)).toEqual([
      'quote',
      'mention',
      'copy',
      'select',
    ])
    expect(actions.map((a) => a.label)).toEqual([
      'Quote message',
      'Mention message',
      'Copy text',
      'Select text',
    ])
  })

  it('leaves out quote when the message has no text', () => {
    const { actions } = build({ hasText: false })
    expect(actions.map((a) => a.id)).toEqual(['mention', 'copy', 'select'])
  })

  it('adds edit & resend for the user’s own message', () => {
    const { actions } = build({ isUser: true })
    expect(actions.map((a) => a.id)).toEqual([
      'quote',
      'mention',
      'editResend',
      'copy',
      'select',
    ])
  })

  it('puts retry or resend in the respond group, named after the kind of retry', () => {
    const label = (retry: Overrides['retry']) =>
      build({ retry }).actions.find((a) => a.id === 'retry')?.label
    expect(label({ kind: 'retryReply', messageId: 'm1' })).toBe('Retry reply')
    expect(label({ kind: 'regenerate' })).toBe('Retry reply')
    const resend = build({ isUser: true, retry: { kind: 'resend' } }).actions
    expect(resend.map((a) => a.id)).toEqual([
      'quote',
      'mention',
      'editResend',
      'retry',
      'copy',
      'select',
    ])
    expect(resend.find((a) => a.id === 'retry')?.label).toBe('Resend message')
  })

  it('orders every action like the desktop app when all are allowed', () => {
    const { actions } = build({
      isUser: true,
      retry: { kind: 'resend' },
      canBranch: true,
      canShare: true,
      canDelete: true,
    })
    expect(actions.map((a) => [a.id, a.group])).toEqual([
      ['quote', 'respond'],
      ['mention', 'respond'],
      ['editResend', 'respond'],
      ['retry', 'respond'],
      ['branch', 'respond'],
      ['copy', 'text'],
      ['select', 'text'],
      ['share', 'text'],
      ['delete', 'danger'],
    ])
    expect(
      actions
        .filter((a) => ['branch', 'share', 'delete'].includes(a.id))
        .map((a) => a.label),
    ).toEqual(['Branch from here', 'Share text', 'Delete message'])
  })

  it('offers each of branch, share and delete only when its flag allows it', () => {
    const ids = (flags: Overrides) => build(flags).actions.map((a) => a.id)
    expect(ids({ canBranch: true })).toContain('branch')
    expect(ids({ canBranch: true })).not.toContain('share')
    expect(ids({ canShare: true })).toContain('share')
    expect(ids({ canShare: true })).not.toContain('delete')
    expect(ids({ canDelete: true }).at(-1)).toBe('delete')
    expect(ids({ canDelete: true })).not.toContain('branch')
  })

  it('shows branch as running while a branch of this thread is on its way', () => {
    const branch = (flags: Overrides) =>
      build({ canBranch: true, ...flags }).actions.find(
        (a) => a.id === 'branch',
      )
    expect(branch({})?.pending).toBeFalsy()
    expect(branch({ branchPending: true })?.pending).toBe(true)
  })

  it('leaves out an allowed action whose handler is missing', () => {
    const { actions } = build({ canDelete: true, onDelete: undefined })
    expect(actions.map((a) => a.id)).not.toContain('delete')
  })

  it('runs each handler, with a light haptic on all but select text', () => {
    const { actions, handlers } = build({
      isUser: true,
      retry: { kind: 'resend' },
      canBranch: true,
      canShare: true,
      canDelete: true,
    })
    const byId = Object.fromEntries(actions.map((a) => [a.id, a]))
    const expected = {
      copy: handlers.onCopy,
      select: handlers.onSelectText,
      quote: handlers.onQuote,
      mention: handlers.onMention,
      editResend: handlers.onEditResend,
      retry: handlers.onRetry,
      branch: handlers.onBranch,
      share: handlers.onShare,
      delete: handlers.onDelete,
    }
    for (const [id, handler] of Object.entries(expected)) {
      mocks.haptic.mockReset()
      byId[id].onSelect()
      expect(handler).toHaveBeenCalledOnce()
      if (id === 'select') expect(mocks.haptic).not.toHaveBeenCalled()
      else expect(mocks.haptic).toHaveBeenCalledWith('light')
    }
  })

  it('marks only delete as danger', () => {
    const { actions } = build({
      isUser: true,
      retry: { kind: 'resend' },
      canBranch: true,
      canShare: true,
      canDelete: true,
    })
    expect(actions.filter((a) => a.tone === 'danger').map((a) => a.id)).toEqual(
      ['delete'],
    )
  })
})

describe('shared entries for hosts with their own list', () => {
  it('builds the same text group a thread offers: copy, select, share', () => {
    const handlers = {
      onCopy: vi.fn(),
      onSelectText: vi.fn(),
      onShare: vi.fn(),
    }
    const actions = messageTextActions({ t, ...handlers })
    expect(actions.map(({ id, group }) => [id, group])).toEqual([
      ['copy', 'text'],
      ['select', 'text'],
      ['share', 'text'],
    ])
    expect(actions.find((action) => action.id === 'share')?.label).toBe(
      'Share text',
    )
    for (const action of actions) action.onSelect()
    expect(handlers.onShare).toHaveBeenCalledOnce()
    // Copy and share give a light haptic, select text none.
    expect(mocks.haptic).toHaveBeenCalledTimes(2)
  })

  it('leaves share out when the host gives no handler', () => {
    expect(
      messageTextActions({ t, onCopy: vi.fn(), onSelectText: vi.fn() }).map(
        (action) => action.id,
      ),
    ).toEqual(['copy', 'select'])
  })

  it('builds quote in the respond group', () => {
    const onQuote = vi.fn()
    const action = messageQuoteAction(t, onQuote)
    expect(action).toMatchObject({ id: 'quote', group: 'respond' })
    action.onSelect()
    expect(onQuote).toHaveBeenCalledOnce()
    expect(mocks.haptic).toHaveBeenCalledWith('light')
  })
})
