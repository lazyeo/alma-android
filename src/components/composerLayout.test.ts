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
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')

describe('shared composer layout', () => {
  it('renders the attachment tray above the textarea and outside the toolbar', () => {
    expect(composerSource).toContain('{attachmentTray}')
    // The entry row (the text box and, folded, its controls) renders after
    // the tray; a composer that does not fold has its controls below it.
    expect(composerSource.indexOf('{attachmentTray}')).toBeLessThan(
      composerSource.indexOf('className="composer-entry"'),
    )
    expect(composerSource.indexOf('className="composer-entry"')).toBeLessThan(
      composerSource.indexOf('{controls}'),
    )
    expect(startSource).toContain('attachmentTray=')
  })

  // Folded, the row is attach, the capsule, the model and the send action:
  // no arrow and no hidden options row in between.
  it('folds into one row: attach, capsule, model, then mic or Send', () => {
    const order = [
      '{folds ? attachmentControl : null}',
      'className="composer-input"',
      '{folds ? modelChip : null}',
      '{folds ? sendAction : null}',
    ].map((marker) => composerSource.indexOf(marker))
    expect(order.every((index) => index > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(composerSource).toContain('<ComposerSendAction')
  })

  // Herdr keeps its own footer (terminal keys, slash commands) but takes
  // the same mic or Send action; the terminal keeps its Enter.
  it('shares the mic or Send action with the Herdr chat composer', () => {
    expect(herdrSource).toContain('<ComposerSendAction')
    expect(herdrSource).toContain(
      "mic={view === 'chat' ? voice?.mic : undefined}",
    )
  })

  it('has no options arrow or folding options row left', () => {
    for (const source of [composerSource, styles]) {
      expect(source).not.toContain('composer-more')
      expect(source).not.toContain('composer-fold')
    }
  })

  it('gives a wrapped folded draft the full width above its controls', () => {
    expect(styles).toMatch(
      /\.composer\[data-folded\]\[data-multiline\] > \.composer-entry \{[^}]*flex-wrap: wrap;/s,
    )
    expect(styles).toMatch(
      /\.composer\[data-folded\]\[data-multiline\] \.composer-input \{[^}]*order: -1;[^}]*flex: 1 0 100%;/s,
    )
  })

  it('lets the folded model chip shorten instead of overflowing', () => {
    expect(styles).toMatch(
      /\.composer\[data-folded\] \.composer-model \{[^}]*flex: 0 1 auto;[^}]*max-width: 40%;/s,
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
