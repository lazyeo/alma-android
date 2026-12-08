import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const composerSource = readFileSync(
  new URL('./Composer.tsx', import.meta.url),
  'utf8',
)
const startSource = readFileSync(
  new URL('../screens/StartScreen.tsx', import.meta.url),
  'utf8',
)
const herdrSource = readFileSync(
  new URL('../herdr/HerdrScreens.tsx', import.meta.url),
  'utf8',
)
const threadSource = readFileSync(
  new URL('../screens/ThreadScreen.tsx', import.meta.url),
  'utf8',
)
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')

describe('shared composer layout', () => {
  it('renders the tray, then the text box, then the tool row', () => {
    const order = [
      '{attachmentTray}',
      'className="composer-entry"',
      'className="composer-controls"',
    ].map((marker) => composerSource.indexOf(marker))
    expect(order.every((index) => index > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(startSource).toContain('attachmentTray=')
  })

  // The tool row is attach, the model chip, then the mic or Send.
  it('ends the tool row with the shared mic or Send action', () => {
    const controls = composerSource.slice(
      composerSource.indexOf('className="composer-controls"'),
    )
    const order = ['{attachmentControl}', '{modelChip}', '{sendAction}'].map(
      (marker) => controls.indexOf(marker),
    )
    expect(order.every((index) => index > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(composerSource).toContain('<ComposerSendAction')
  })

  // A thread, Alma's conversation (a persona thread) and a Herdr chat all
  // render the one Composer and its full-screen editor; none keeps a box
  // of its own.
  it('is the one composer of threads, Alma and Herdr', () => {
    for (const source of [threadSource, herdrSource]) {
      expect(source).toContain('<Composer\n')
      expect(source).toContain('<ComposerEditorOverlay')
      expect(source).toContain('useComposerEditor(')
      expect(source).not.toContain('<textarea')
    }
    expect(herdrSource).not.toContain('<ComposerSendAction')
  })

  it('has no folded one-row layout or options arrow left', () => {
    for (const source of [composerSource, styles]) {
      expect(source).not.toContain('composer-more')
      expect(source).not.toContain('composer-fold')
      expect(source).not.toContain('data-folded')
      expect(source).not.toContain('data-multiline')
    }
    expect(composerSource).not.toContain('collapsible')
  })

  // The draft grows the box and is never narrowed by the controls.
  it('lets the text box grow over the full width', () => {
    expect(styles).toMatch(
      /\.composer textarea \{[^}]*max-height: min\(40dvh, 288px\);[^}]*field-sizing: content;/s,
    )
    expect(styles).toMatch(
      /\.composer-entry > \.composer-input \{[^}]*flex: 1 1 auto;/s,
    )
  })

  // The shell is the field: no default focus border or ring on the box.
  it('draws no focus border or ring on the text box', () => {
    expect(styles).toMatch(
      /\.composer textarea:focus,\n\.composer textarea:focus-visible \{[^}]*border: 0;[^}]*outline: 0;[^}]*box-shadow: none;/s,
    )
  })

  it('lets the model name shorten before the effort and the bolt', () => {
    expect(styles).toMatch(
      /\.composer-model \.composer-model-name \{[^}]*flex: 0 1 auto;[^}]*min-width: 0;/s,
    )
    expect(styles).toMatch(
      /\.composer-model \.composer-model-effort \{[^}]*flex: 0 0 auto;/s,
    )
    expect(styles).toMatch(
      /\.composer-chip span \{[^}]*text-overflow: ellipsis;/s,
    )
  })

  it('fits composer options without horizontal scrolling', () => {
    expect(composerSource).toContain('className="composer-options"')
    expect(styles).toMatch(/\.composer-options \{[^}]*overflow-x: visible;/s)
    expect(styles).toMatch(/\.composer-chip \{[^}]*flex: 1 1 auto;/s)
    expect(styles).not.toMatch(/\.composer-chip \{[^}]*max-width:/s)
  })

  it('includes the bottom safe area in the composer visual margin', () => {
    expect(styles).not.toMatch(
      /\.composer-shell \{[^}]*padding-bottom: var\(--safe-bottom\);/s,
    )
    expect(styles).toMatch(/\.composer-shell \{[^}]*margin: 8px 10px;/s)
    expect(styles).toMatch(
      /\.composer-shell \{[^}]*margin-bottom: calc\(8px \+ var\(--safe-bottom\)\);/s,
    )
  })

  it('keeps the expand-editor button above the textarea hit target', () => {
    expect(styles).toMatch(/\.expand-editor \{[^}]*z-index: 2;/s)
  })

  it('hides the start-page back button in split layout', () => {
    expect(startSource).toContain("mode === 'single'")
  })

  it('uses a full-width sidebar-colored header in the split sidebar', () => {
    const rule = styles.match(
      /\.split-sidebar \.thread-list-header \{([^}]*)\}/s,
    )?.[1]
    expect(rule).toContain('background: var(--sidebar);')
    expect(rule).toContain('margin-inline: -12px;')
    expect(rule).toContain('padding-inline: 12px;')
    expect(rule).toContain('width: calc(100% + 24px);')
  })
})
