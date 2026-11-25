import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes } from 'mdast'

type Range = [number, number]

/**
 * Source offsets, in document order, of text Markdown takes verbatim and so
 * never holds math: code, raw HTML and `<…>` autolinks (where a backslash
 * would end up in the URL).
 */
function codeRanges(text: string): Range[] {
  const ranges: Range[] = []
  function collectCode(node: Nodes) {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    const verbatim =
      node.type === 'code' ||
      node.type === 'inlineCode' ||
      node.type === 'html' ||
      (node.type === 'link' && start !== undefined && text[start] === '<')
    if (verbatim) {
      if (start !== undefined && end !== undefined) ranges.push([start, end])
    } else if ('children' in node) {
      node.children.forEach(collectCode)
    }
  }
  collectCode(fromMarkdown(text))
  return ranges
}

/** End of the range holding `offset`; binary search, as scans call it per character. */
function codeEndAt(ranges: Range[], offset: number) {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const [start, end] = ranges[middle]
    if (offset < start) high = middle - 1
    else if (offset >= end) low = middle + 1
    else return end
  }
  return undefined
}

function dollarRun(text: string, offset: number) {
  let end = offset
  while (text[end] === '$') end++
  return end - offset
}

const BLANK_LINE = /\n[^\S\n]*\n/y

/**
 * Offset of the `$` run of `length` that closes a span opened before `from`,
 * or -1. Text math ends at a blank line; a `$$` block opened at a line start
 * may hold blank lines.
 */
function closingDollars(
  text: string,
  from: number,
  length: number,
  ranges: Range[],
  acrossBlankLines: boolean,
) {
  for (let i = from; i < text.length; i++) {
    const codeEnd = codeEndAt(ranges, i)
    if (codeEnd !== undefined) {
      i = codeEnd - 1
    } else if (text[i] === '\\') {
      i++
    } else if (text[i] === '\n' && !acrossBlankLines) {
      BLANK_LINE.lastIndex = i
      if (BLANK_LINE.test(text)) return -1
    } else if (text[i] === '$') {
      const run = dollarRun(text, i)
      if (run === length) return i
      i += run - 1
    }
  }
  return -1
}

const CJK_OR_FULL_WIDTH = /[　-鿿＀-￯]/

/**
 * Whether the single `$` at `open` is prose rather than a formula opener.
 * `$` then a digit is money unless it opens a closed formula, as on the
 * desktop: `$15$` and `$1,1,1$` are math; `$5 and $10`, `$5-$10`, `$1,000`,
 * `US$5`, `$5.$x$` and `费用$100，公式$x$` are not. A formula closes on the
 * same line with no digit after it, and its body does not end in punctuation
 * or contain CJK text. Any `$` whose span ends in a space but does not start
 * with one (`$HOME and $PATH`) is prose too, as in Pandoc.
 */
function isLiteralDollar(text: string, open: number, close: number) {
  const digitLed = /\d/.test(text[open + 1] ?? '')
  if (close < 0) return digitLed
  const body = text.slice(open + 1, close)
  if (/\s$/.test(body) && !/^\s/.test(body)) return true
  if (!digitLed) return false
  return (
    /[A-Za-z0-9]/.test(text[open - 1] ?? '') ||
    body.includes('\n') ||
    /[.,;:!?]$/.test(body) ||
    CJK_OR_FULL_WIDTH.test(body) ||
    /\d/.test(text[close + 1] ?? '')
  )
}

/**
 * Escape dollar amounts (and other prose `$`, see isLiteralDollar) outside
 * Markdown code so single-dollar math can stay on. Scans left to right like
 * the math parser, so a formula's closing `$` (as in `$x$5`) is never taken
 * for the start of an amount.
 */
export function guardCurrency(text: string): string {
  if (!text.includes('$')) return text
  const ranges = codeRanges(text)
  // Splice by parser offsets rather than serializing the tree, preserving code
  // bytes (including indentation, delimiters and line endings) exactly.
  let out = ''
  let copied = 0
  for (let i = 0; i < text.length; i++) {
    const codeEnd = codeEndAt(ranges, i)
    if (codeEnd !== undefined) {
      i = codeEnd - 1
      continue
    }
    if (text[i] === '\\') {
      i++
      continue
    }
    if (text[i] !== '$') continue
    const run = dollarRun(text, i)
    const lineStart = text.lastIndexOf('\n', i - 1) + 1
    const opensBlock = run > 1 && !text.slice(lineStart, i).trim()
    const close = closingDollars(text, i + run, run, ranges, opensBlock)
    if (run === 1 && isLiteralDollar(text, i, close)) {
      out += `${text.slice(copied, i)}\\$`
      copied = i + 1
      continue
    }
    i = (close < 0 ? i : close) + run - 1
  }
  return out + text.slice(copied)
}

/** Offset of the unescaped `\` + `closer` ending a span, or -1 at a blank line. */
function closingDelimiter(
  text: string,
  from: number,
  closer: string,
  ranges: Range[],
) {
  for (let i = from; i < text.length; i++) {
    const codeEnd = codeEndAt(ranges, i)
    if (codeEnd !== undefined) {
      i = codeEnd - 1
    } else if (text[i] === '\\') {
      if (text[i + 1] === closer) return i
      i++
    } else if (text[i] === '\n') {
      BLANK_LINE.lastIndex = i
      if (BLANK_LINE.test(text)) return -1
    }
  }
  return -1
}

const lineAround = (text: string, offset: number) =>
  text.slice(
    text.lastIndexOf('\n', offset - 1) + 1,
    (text.indexOf('\n', offset) + 1 || text.length + 1) - 1,
  )

/** TeX for a GFM table row, where a bare `|` would end the cell. */
const cellSafe = (text: string, offset: number, tex: string) =>
  /^\s*\|/.test(lineAround(text, offset))
    ? tex.replace(/\\\|/g, '\\Vert ').replace(/\|/g, '\\vert ').trimEnd()
    : tex

/**
 * Dollar form of the \[…\] or \(…\) at `start`…`close`, or undefined to leave
 * it as escaped brackets. A \[…\] alone on its lines becomes a `$$` block
 * repeating the line's indentation and `>` markers, so it stays inside its
 * list item or quote. Mid-line \[…\] must look like TeX, since `\[1\]` and
 * `\[optional\]` are common escaped brackets.
 */
function dollarMath(text: string, start: number, close: number) {
  const body = text.slice(start + 2, close)
  if (!body.trim() || body.includes('$')) return undefined
  if (text[start + 1] === '(') return `$${cellSafe(text, start, body.trim())}$`
  const prefix = text.slice(text.lastIndexOf('\n', start - 1) + 1, start)
  const lineEnd = text.indexOf('\n', close)
  const rest = text.slice(close + 2, lineEnd < 0 ? undefined : lineEnd)
  if (/^[ \t>]*$/.test(prefix) && !rest.trim()) {
    const container = prefix.includes('>') ? /^[ \t>]*/ : /^[ \t]*/
    const lines = body
      .split('\n')
      .map((line) => line.replace(container, '').trimEnd())
      .filter(Boolean)
    return ['$$', ...lines.map((line) => prefix + line), `${prefix}$$`].join(
      '\n',
    )
  }
  if (!/[\\^_=+<>{}]/.test(body)) return undefined
  return `$$${cellSafe(text, start, body.trim())}$$`
}

/**
 * Assistants often write LaTeX's \(…\) and \[…\], which Markdown reads as
 * escaped brackets. Rewrite them as dollar math outside code. Each opener is
 * tried on its own, so a stray or unclosed one (as while a reply streams)
 * never hides the formulas after it. Left alone: an opener after an ASCII
 * letter, digit or `:` (`arr\[0\]`, `C:\(x86\)`), an escaped backslash
 * (`\\(`), an empty body or one holding `$`, and spans crossing a blank line.
 */
export function normalizeMathDelimiters(text: string): string {
  if (!/\\[([]/.test(text)) return text
  const ranges = codeRanges(text)
  let out = ''
  let copied = 0
  for (const opener of text.matchAll(/(?<![\\A-Za-z0-9:])\\([([])/g)) {
    const start = opener.index
    if (start < copied || codeEndAt(ranges, start) !== undefined) continue
    const closer = opener[1] === '(' ? ')' : ']'
    const close = closingDelimiter(text, start + 2, closer, ranges)
    const math = close < 0 ? undefined : dollarMath(text, start, close)
    if (math === undefined) continue
    out += text.slice(copied, start)
    // `$a$$b$` would fuse into one `$$` run.
    out += out.endsWith('$') ? ` ${math}` : math
    if (text[close + 2] === '$') out += ' '
    copied = close + 2
  }
  return out + text.slice(copied)
}

export function closedFence(source: string): boolean {
  const lines = source.trimEnd().split('\n')
  const open = /^\s*(`{3,}|~{3,})\w*/.exec(lines[0])?.[1]
  const close = /^\s*(`{3,}|~{3,})\s*$/.exec(lines.at(-1) ?? '')?.[1]
  return (
    lines.length > 1 &&
    !!open &&
    !!close &&
    open[0] === close[0] &&
    close.length >= open.length
  )
}
