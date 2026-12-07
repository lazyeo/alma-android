// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
    collapsible: true,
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

describe('the folded composer', () => {
  it('is one row: attach, the capsule, the model and the send action', () => {
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      voice: voice(),
    })
    const row = entry()
    const chip = screen.getByRole('button', { name: /Claude Opus/ })
    for (const control of [attach()!, box(), chip, mic()!])
      expect(row.contains(control)).toBe(true)
    expect(follows(attach()!, box())).toBe(true)
    expect(follows(box(), chip)).toBe(true)
    expect(follows(chip, mic()!)).toBe(true)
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

  it('names the model and its effort on the chip, showing only the model', () => {
    renderComposer({
      models: MODELS,
      model: 'p1:claude-opus',
      effort: 'high',
    })
    const chip = screen.getByRole('button', {
      name: 'Model: Claude Opus, reasoning effort: High',
    })
    expect(chip.textContent).toBe('Claude Opus')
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

  // The wrapped layout widens the box it measures; the flag must not flip
  // back just because the draft now fits the wide box.
  it('keeps the wrapped layout until the draft fits the one-row capsule', () => {
    let notify = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: (text: string) => ({ width: text.length * 8 }),
    } as never)
    const size = { height: 50, width: 120 }
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(
      () => size.height,
    )
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
      () => size.width,
    )
    const style = {
      minHeight: '32px',
      lineHeight: '24px',
      padding: '4px 6px',
    }
    const multiline = () =>
      document.querySelector('.composer')?.hasAttribute('data-multiline')
    try {
      // An empty box whose hint wraps stays one row.
      const view = renderComposer({ value: '', textareaProps: { style } })
      act(() => notify())
      expect(multiline()).toBe(false)

      // 24 characters (192px) wrap in the 108px one-row text width.
      view.rerender({ value: 'Wraps on a narrow phone.' })
      expect(multiline()).toBe(true)

      // Full width fits it on one line: still wrapped, no flip.
      Object.assign(size, { height: 32, width: 300 })
      act(() => notify())
      expect(multiline()).toBe(true)
      act(() => notify())
      expect(multiline()).toBe(true)

      // A draft that fits the one-row capsule goes back to one row.
      view.rerender({ value: 'Short' })
      expect(multiline()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  // The full-screen editor is for typing: no hold, no mic.
  it('offers no mic in the full-screen editor', () => {
    renderComposer({ voice: voice(), expanded: true })
    expect(mic()).toBeNull()
  })
})

describe('the composer that does not fold (a new thread)', () => {
  it('puts attach, project and model below the text, the send action last', () => {
    renderComposer({
      collapsible: false,
      models: MODELS,
      model: 'p1:claude-opus',
      projects: [{ id: 'w1', name: 'Alma', path: '/alma' }] as never,
      projectId: 'w1',
      onProjectChange: vi.fn(),
      voice: voice(),
    })
    const row = document.querySelector('.composer-controls')!
    expect(follows(entry(), row)).toBe(true)
    const project = screen.getByRole('button', { name: /Alma/ })
    const chip = screen.getByRole('button', { name: /Claude Opus/ })
    for (const control of [attach()!, project, chip, mic()!])
      expect(row.contains(control)).toBe(true)
    expect(follows(attach()!, project)).toBe(true)
    expect(follows(project, chip)).toBe(true)
    expect(follows(chip, mic()!)).toBe(true)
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

  it('holds the reasoning effort, with no separate effort chip', () => {
    const { onEffortChange } = openSheet()
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Reasoning effort')
    fireEvent.click(screen.getByRole('button', { name: 'High' }))
    expect(onEffortChange).toHaveBeenCalledWith('high')
    expect(document.querySelector('.composer .lucide-brain')).toBeNull()
  })

  it('holds the fast mode switch, with no separate fast chip', () => {
    const { onFastModeChange } = openSheet({ fastMode: false })
    expect(document.querySelector('.fast-chip')).toBeNull()
    const toggle = screen.getByRole('switch', { name: 'Fast mode' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(onFastModeChange).toHaveBeenCalledTimes(1)
  })

  it('offers no effort or fast mode for a model without them', () => {
    openSheet({ model: 'p1:claude-haiku' })
    expect(screen.getByRole('dialog').textContent).not.toContain(
      'Reasoning effort',
    )
    expect(screen.queryByRole('switch', { name: 'Fast mode' })).toBeNull()
  })
})
