import { beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n'
import { threadMessageActions } from './threadMessageActions'

const mocks = vi.hoisted(() => ({ haptic: vi.fn() }))
vi.mock('../haptics', () => ({ haptic: mocks.haptic }))

beforeEach(() => mocks.haptic.mockReset())

function build(
  overrides: Partial<Parameters<typeof threadMessageActions>[0]> = {},
) {
  const handlers = {
    onCopy: vi.fn(),
    onSelectText: vi.fn(),
    onQuote: vi.fn(),
    onMention: vi.fn(),
    onEditResend: vi.fn(),
    onRetry: vi.fn(),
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
  it('offers copy, select, quote and mention for an assistant reply with text', () => {
    const { actions } = build()
    expect(actions.map((a) => a.id)).toEqual([
      'copy',
      'select',
      'quote',
      'mention',
    ])
    expect(actions.map((a) => a.label)).toEqual([
      'Copy text',
      'Select text',
      'Quote message',
      'Mention message',
    ])
  })

  it('leaves out quote when the message has no text', () => {
    const { actions } = build({ hasText: false })
    expect(actions.map((a) => a.id)).toEqual(['copy', 'select', 'mention'])
  })

  it('adds edit & resend for the user’s own message', () => {
    const { actions } = build({ isUser: true })
    expect(actions.map((a) => a.id)).toEqual([
      'copy',
      'select',
      'quote',
      'mention',
      'editResend',
    ])
  })

  it('ends with retry or resend, named after the kind of retry', () => {
    expect(
      build({ retry: { kind: 'retryReply', messageId: 'm1' } }).actions.at(-1)
        ?.label,
    ).toBe('Retry reply')
    expect(build({ retry: { kind: 'regenerate' } }).actions.at(-1)?.label).toBe(
      'Retry reply',
    )
    const resend = build({ isUser: true, retry: { kind: 'resend' } }).actions
    expect(resend.map((a) => a.id)).toEqual([
      'copy',
      'select',
      'quote',
      'mention',
      'editResend',
      'retry',
    ])
    expect(resend.at(-1)?.label).toBe('Resend message')
  })

  it('runs each handler, with a light haptic on all but select text', () => {
    const { actions, handlers } = build({
      isUser: true,
      retry: { kind: 'resend' },
    })
    const byId = Object.fromEntries(actions.map((a) => [a.id, a]))
    const expected = {
      copy: handlers.onCopy,
      select: handlers.onSelectText,
      quote: handlers.onQuote,
      mention: handlers.onMention,
      editResend: handlers.onEditResend,
      retry: handlers.onRetry,
    }
    for (const [id, handler] of Object.entries(expected)) {
      mocks.haptic.mockReset()
      byId[id].onSelect()
      expect(handler).toHaveBeenCalledOnce()
      if (id === 'select') expect(mocks.haptic).not.toHaveBeenCalled()
      else expect(mocks.haptic).toHaveBeenCalledWith('light')
    }
  })

  it('never marks a thread action as danger', () => {
    const { actions } = build({ isUser: true, retry: { kind: 'resend' } })
    expect(actions.every((a) => a.tone === undefined)).toBe(true)
  })
})
