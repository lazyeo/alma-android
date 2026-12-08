// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Composer } from './Composer'

vi.mock('../haptics', () => ({ haptic: vi.fn(async () => undefined) }))

type Props = ComponentProps<typeof Composer>

function renderComposer(props: Partial<Props> = {}) {
  const onSend = vi.fn()
  const all: Props = {
    value: '',
    onChange: vi.fn(),
    onSend,
    placeholder: 'Message',
    model: '',
    models: [],
    onModelChange: vi.fn(),
    effort: 'off',
    onEffortChange: vi.fn(),
    attachmentControl: <button type="button">Attach</button>,
    disabled: true,
    ...props,
  }
  const view = render(<Composer {...all} />)
  return {
    onSend,
    rerender: (next: Partial<Props>) =>
      view.rerender(<Composer {...all} {...next} />),
  }
}

const attach = () => screen.queryByRole('button', { name: 'Attach' })
const send = () => screen.queryByRole('button', { name: 'Send message' })
const mic = () => screen.queryByRole('button', { name: 'Dictate' })
const box = () => document.querySelector('textarea')!
const entry = () => document.querySelector('.composer-entry')!
const follows = (a: Node, b: Node) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

const voice = (charging = false) => ({
  textHold: {} as never,
  mic: { onClick: vi.fn() } as never,
  hint: 'Hold to talk, tap to type',
  view: null,
  charging,
})

const MODELS = [
  {
    id: 'p1:claude-opus',
    modelId: 'claude-opus',
    name: 'Claude Opus',
    provider: 'Anthropic',
    providerId: 'p1',
    capabilities: {
      reasoning: true,
      reasoningLevels: ['low', 'high'],
      serviceTiers: ['priority'],
    },
  },
  {
    id: 'p1:claude-haiku',
    modelId: 'claude-haiku',
    name: 'Claude Haiku',
    provider: 'Anthropic',
    providerId: 'p1',
    capabilities: {},
  },
] as unknown as Props['models']

afterEach(cleanup)

describe('the composer', () => {
  // The capsule holds only the text and the send action; attach, the model
  // and its effort ride one chip row above it, so nothing sits beside it.
  it('puts attach, the model and its effort above a capsule of text and send', () => {
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      effort: 'high',
      voice: voice(),
    })
    const chips = document.querySelector('.composer > .composer-controls')!
    const row = document.querySelector('.composer > .composer-row')!
    const chip = screen.getByRole('button', { name: /Claude Opus/ })
    const effortChip = screen.getByRole('button', {
      name: 'Reasoning effort: High',
    })
    for (const control of [attach()!, chip, effortChip])
      expect(chips.contains(control)).toBe(true)
    expect(follows(attach()!, chip)).toBe(true)
    expect(follows(chip, effortChip)).toBe(true)
    expect(follows(chips, row)).toBe(true)
    expect(row.children).toHaveLength(1)
    for (const control of [box(), mic()!])
      expect(entry().contains(control)).toBe(true)
    expect(entry().hasAttribute('data-hold-area')).toBe(true)
  })

  it('has no options arrow and no hidden options row', () => {
    renderComposer()
    expect(screen.queryByRole('button', { name: /options/i })).toBeNull()
    expect(document.querySelector('.composer-fold')).toBeNull()
    expect(document.querySelector('.composer-more')).toBeNull()
  })

  // One tap on + is the attachment control itself: no arrow first.
  it('offers the attachment control at rest, without focusing the box', () => {
    const onAttach = vi.fn()
    renderComposer({
      attachmentControl: (
        <button type="button" onClick={onAttach}>
          Attach
        </button>
      ),
    })
    fireEvent.click(attach()!)
    expect(onAttach).toHaveBeenCalledTimes(1)
    expect(document.activeElement).not.toBe(box())
  })

  it('shows only the model on its chip; effort is a chip of its own', () => {
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      effort: 'high',
    })
    const chip = screen.getByRole('button', { name: 'Model: Claude Opus' })
    expect(chip.textContent).toBe('Claude Opus')
    fireEvent.click(
      screen.getByRole('button', { name: 'Reasoning effort: High' }),
    )
    expect(screen.getByRole('dialog').textContent).toContain('Reasoning effort')
  })

  it('offers no effort chip for a model without reasoning', () => {
    renderComposer({ models: MODELS, model: 'p1:claude-haiku' })
    expect(
      screen.queryByRole('button', { name: /Reasoning effort/ }),
    ).toBeNull()
  })

  // Fast mode is a chip of its own, one tap from the composer.
  it('toggles fast mode from its own chip', () => {
    const onFastModeChange = vi.fn()
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      fastMode: true,
      onFastModeChange,
    })
    const fast = screen.getByRole('button', { name: 'Fast mode' })
    expect(fast.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(fast)
    expect(onFastModeChange).toHaveBeenCalledTimes(1)
  })

  it('offers no fast chip for a model without fast mode', () => {
    renderComposer({
      models: MODELS,
      model: 'p1:claude-haiku',
      onFastModeChange: vi.fn(),
    })
    expect(screen.queryByRole('button', { name: 'Fast mode' })).toBeNull()
  })

  it('has no model chip without models (a Herdr chat)', () => {
    renderComposer({ models: undefined })
    expect(screen.queryByRole('button', { name: /Model/ })).toBeNull()
  })

  it('shows the mic while there is nothing to send, and Send once there is', () => {
    const { rerender } = renderComposer({ voice: voice() })
    expect(mic()).not.toBeNull()
    expect(send()).toBeNull()
    rerender({ voice: voice(), value: 'hi', disabled: false })
    expect(mic()).toBeNull()
    expect(send()).not.toBeNull()
  })

  it('shows Send for attachments alone, not the mic', () => {
    renderComposer({ voice: voice(), empty: false, disabled: false })
    expect(mic()).toBeNull()
    expect(send()).not.toBeNull()
  })

  it('keeps a disabled Send where there is no voice input (web)', () => {
    renderComposer()
    expect(mic()).toBeNull()
    expect(send()?.hasAttribute('disabled')).toBe(true)
  })

  it('wires the mic to the voice input', () => {
    const input = voice()
    renderComposer({ voice: input })
    fireEvent.click(mic()!)
    expect((input.mic as { onClick: () => void }).onClick).toHaveBeenCalled()
  })

  it('keeps the editor focused until Send is clicked', () => {
    const onSend = vi.fn(() => expect(document.activeElement).toBe(box()))
    renderComposer({ value: 'hi', disabled: false, onSend })
    box().focus()
    const button = send()!
    expect(fireEvent.mouseDown(button, { button: 0 })).toBe(false)
    expect(document.activeElement).toBe(box())
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(document.activeElement).not.toBe(box())
  })

  it('leaves an IME candidate in the editor until composition ends', () => {
    const onEnd = vi.fn()
    const { onSend, rerender } = renderComposer({
      value: 'ni',
      disabled: false,
      textareaProps: { onCompositionEnd: onEnd },
    })
    fireEvent.focus(box())
    fireEvent.compositionStart(box())
    fireEvent.click(send()!)
    expect(onSend).not.toHaveBeenCalled()

    rerender({ value: '你' })
    fireEvent.compositionEnd(box(), { data: '你' })
    expect(onEnd).toHaveBeenCalledTimes(1)
    fireEvent.click(send()!)
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('fills the capsule while a long press charges', () => {
    renderComposer({ voice: voice(true) })
    const capsule = document.querySelector('[data-hold-area]')
    expect(capsule?.getAttribute('data-charging')).toBe('true')
    expect(
      document.querySelector('textarea')?.getAttribute('placeholder'),
    ).toBe('Hold to talk, tap to type')
  })

  // Past a few lines the draft offers the full-screen editor, measured
  // from the box, so a draft set from outside counts like typing.
  it('offers the full-screen editor once the draft runs long', () => {
    let height = 40
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(
      () => height,
    )
    try {
      const onExpand = vi.fn()
      const view = renderComposer({ value: 'Short', onExpand })
      const expand = () =>
        screen.queryByRole('button', { name: 'Expand editor' })
      expect(expand()).toBeNull()
      height = 200
      view.rerender({ value: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6' })
      fireEvent.click(expand()!)
      expect(onExpand).toHaveBeenCalledTimes(1)
      // Not inside the editor itself, nor without somewhere to expand to.
      view.rerender({ expanded: true })
      expect(expand()).toBeNull()
      view.rerender({ expanded: false, onExpand: undefined })
      expect(expand()).toBeNull()
    } finally {
      vi.restoreAllMocks()
    }
  })

  // The full-screen editor is for typing: no hold, no mic.
  it('offers no mic in the full-screen editor', () => {
    renderComposer({ voice: voice(), expanded: true })
    expect(mic()).toBeNull()
  })
})

describe("a new thread's composer", () => {
  it('puts attach, then the project, then the model in the chip row', () => {
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      projects: [{ id: 'w1', name: 'Alma', path: '/alma' }] as never,
      projectId: 'w1',
      onProjectChange: vi.fn(),
      voice: voice(),
    })
    const chips = document.querySelector('.composer > .composer-controls')!
    const project = screen.getByRole('button', { name: /Alma/ })
    const chip = screen.getByRole('button', { name: /Claude Opus/ })
    for (const control of [project, chip])
      expect(chips.contains(control)).toBe(true)
    expect(follows(project, chip)).toBe(true)
    expect(follows(attach()!, project)).toBe(true)
    expect(follows(attach()!, mic()!)).toBe(true)
  })
})

describe('the model sheet', () => {
  function openSheet(props: Partial<Props> = {}) {
    const handlers = {
      onEffortChange: vi.fn(),
      onModelChange: vi.fn(),
      onFastModeChange: vi.fn(),
    }
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      effort: 'low',
      ...handlers,
      ...props,
    })
    fireEvent.click(screen.getByRole('button', { name: /^Model: / }))
    return handlers
  }

  it('switches the model', () => {
    const { onModelChange } = openSheet()
    fireEvent.click(screen.getByText('Claude Haiku'))
    expect(onModelChange).toHaveBeenCalledWith('p1:claude-haiku')
  })

  it('leaves the reasoning effort to its own chip', () => {
    openSheet()
    expect(screen.getByRole('dialog').textContent).not.toContain(
      'Reasoning effort',
    )
  })

  it('changes the reasoning effort from its chip', () => {
    const onEffortChange = vi.fn()
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      effort: 'low',
      onEffortChange,
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'Reasoning effort: Low' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'High' }))
    expect(onEffortChange).toHaveBeenCalledWith('high')
  })

  it('leaves fast mode to its chip', () => {
    openSheet({ fastMode: false, onFastModeChange: vi.fn() })
    expect(screen.queryByRole('switch', { name: 'Fast mode' })).toBeNull()
  })

  it('offers no effort for a model without it', () => {
    openSheet({ model: 'p1:claude-haiku' })
    expect(screen.getByRole('dialog').textContent).not.toContain(
      'Reasoning effort',
    )
    expect(screen.queryByRole('switch', { name: 'Fast mode' })).toBeNull()
  })
})
