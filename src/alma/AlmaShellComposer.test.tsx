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

// The stand-in draws the thread composer at rest: the text box, then the
// tool row of attach, the model and the send action.
describe('AlmaShell composer', () => {
  const renderShell = () =>
    render(
      <MemoryRouter>
        <AlmaShell desktopId="d1" backPath="/" />
      </MemoryRouter>,
    )

  it('draws attach and the model chip above, then the capsule and its mic', () => {
    speech.available = true
    renderShell()
    const composer = document.querySelector('.composer')!
    const [chips, row] = [...composer.children]
    expect(chips.className).toBe('composer-controls')
    const [attach, model] = [...chips.children]
    expect(attach.querySelector('.lucide-plus')).not.toBeNull()
    // The same chip, with the label the thread shows before its models
    // load, so nothing moves at the hand-off.
    expect(model.textContent).toBe('Model')
    expect(row.className).toBe('composer-row')
    const [entry] = [...row.children]
    expect(row.children).toHaveLength(1)
    expect(entry.querySelector('textarea')?.placeholder).toBe(
      'Hold to talk, tap to type',
    )
    const action = entry.querySelector('.composer-entry-line')!.lastElementChild
    expect(action?.classList.contains('composer-mic')).toBe(true)
  })

  it('draws a disabled Send where there is no voice input', () => {
    speech.available = false
    renderShell()
    const action = document.querySelector(
      '.composer-entry-line',
    )!.lastElementChild
    expect(action?.classList.contains('send')).toBe(true)
    expect(action?.hasAttribute('disabled')).toBe(true)
  })

  it('has no options arrow rule left to mirror', () => {
    expect(styles).not.toContain('.composer-more')
  })
})
