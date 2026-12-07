// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AlmaShell } from './AlmaShell'

const speech = vi.hoisted(() => ({ available: false }))
vi.mock('../speech/nativeSpeech', () => ({
  speechAvailable: () => speech.available,
}))

const styles = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8')

beforeEach(() => {
  // A phone: the single-pane layout.
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
})
afterEach(cleanup)

// The stand-in draws the thread composer at rest: the folded row of
// attach, the capsule and the send action, with no options arrow.
describe('AlmaShell composer', () => {
  const renderShell = () =>
    render(
      <MemoryRouter>
        <AlmaShell desktopId="d1" backPath="/" />
      </MemoryRouter>,
    )

  it('draws the folded row: attach, the capsule, the model, then the mic', () => {
    speech.available = true
    renderShell()
    const composer = document.querySelector('.composer')
    expect(composer?.getAttribute('data-folded')).toBe('true')
    const entry = document.querySelector('.composer-entry')!
    const [attach, input, model, action] = [...entry.children]
    expect(attach.querySelector('.lucide-plus')).not.toBeNull()
    expect(input.className).toBe('composer-input')
    expect(input.querySelector('textarea')?.placeholder).toBe(
      'Hold to talk, tap to type',
    )
    // The same chip, with the label the thread shows before its models
    // load, so the row keeps its geometry at the hand-off.
    expect(model.className).toBe('composer-chip composer-model')
    expect(model.textContent).toBe('Model')
    expect(action.classList.contains('composer-mic')).toBe(true)
    expect(document.querySelector('.composer-more')).toBeNull()
  })

  it('draws a disabled Send where there is no voice input', () => {
    speech.available = false
    renderShell()
    const action = document.querySelector('.composer-entry')!.lastElementChild
    expect(action?.classList.contains('send')).toBe(true)
    expect(action?.hasAttribute('disabled')).toBe(true)
  })

  it('has no options arrow rule left to mirror', () => {
    expect(styles).not.toContain('.composer-more')
  })
})
