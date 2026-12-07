export type FoldedMultilineInput = {
  /** Whether the folded composer is in its wrapped (two-row) layout now. */
  multiline: boolean
  draft: string
  /** The text box is taller than one line in the current layout. */
  wraps: boolean
  /**
   * Whether the draft would fit on one line in the one-row capsule;
   * undefined when it cannot be measured. Only asked while multiline.
   */
  fitsOneRow: () => boolean | undefined
}

/**
 * Decides the folded composer's layout. The wrapped layout widens the text
 * box it measures, so leaving it is judged against the one-row capsule's
 * width rather than the current height; otherwise a draft that wraps in
 * the row but fits the wide box flips the layout on every frame.
 */
export function nextFoldedMultiline({
  multiline,
  draft,
  wraps,
  fitsOneRow,
}: FoldedMultilineInput): boolean {
  // An empty box shows the hint; the hint never wraps the layout.
  if (!draft) return false
  if (!multiline) return wraps
  if (wraps || draft.includes('\n')) return true
  return fitsOneRow() !== true
}
