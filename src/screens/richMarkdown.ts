import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes } from 'mdast'

type Range = [number, number]

/** Source offsets of code spans and blocks, which never hold math. */
function codeRanges(text: string): Range[] {
  const ranges: Range[] = []
  function collectCode(node: Nodes) {
    if (node.type === 'code' || node.type === 'inlineCode') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start !== undefined && end !== undefined) ranges.push([start, end])
    } else if ('children' in node) {
      node.children.forEach(collectCode)
    }
  }
  collectCode(fromMarkdown(text))
  return ranges
}

const codeEndAt = (ranges: Range[], offset: number) =>
  ranges.find(([start, end]) => start <= offset && offset < end)?.[1]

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

/**
 * `$` then a digit is money unless it opens a closed formula, as on the
 * desktop: `$15$` and `$1,1,1$` are math; `$5 and $10`, `$5-$10`, `$1,000`
 * and `US$5` are not. As in Pandoc, a formula's closing `$` has no space
 * before it and no digit after it; it must also close on the same line.
 */
function isAmount(text: string, open: number, close: number) {
  if (/[A-Za-z0-9]/.test(text[open - 1] ?? '')) return true
  if (close < 0) return true
  const body = text.slice(open + 1, close)
  return (
    /\s$/.test(body) || body.includes('\n') || /\d/.test(text[close + 1] ?? '')
  )
}

/**
 * Escape dollar amounts outside Markdown code so single-dollar math can stay
 * on. Scans left to right like the math parser, so a formula's closing `$`
 * (as in `$x$5`) is never taken for the start of an amount.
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
    if (run === 1 && /\d/.test(text[i + 1] ?? '') && isAmount(text, i, close)) {
      out += `${text.slice(copied, i)}\\$`
      copied = i + 1
      continue
    }
    i = (close < 0 ? i : close) + run - 1
  }
  return out + text.slice(copied)
}

/**
 * Assistants often write LaTeX's \(…\) and \[…\], which Markdown reads as
 * escaped brackets. Rewrite them as `$…$` and `$$…$$` outside code. A \[…\]
 * alone on its lines becomes a `$$` block at the same indentation, so it
 * stays inside a list item. Left alone: an opener right after an ASCII letter
 * or digit (`arr\[0\]`), an escaped backslash (`\\(`), an empty or `x` body
 * (an escaped task box), and spans crossing a blank line.
 */
export function normalizeMathDelimiters(text: string): string {
  if (!/\\[([]/.test(text)) return text
  const ranges = codeRanges(text)
  return text.replace(
    /(?<![\\A-Za-z0-9])\\([([])([\s\S]+?)(?<!\\)\\([)\]])/g,
    (match, open: string, body: string, close: string, offset: number) => {
      if ((open === '(') !== (close === ')')) return match
      if (/\n[^\S\n]*\n/.test(body) || /^\s*[xX]?\s*$/.test(body)) return match
      const end = offset + match.length
      if (ranges.some(([start, stop]) => start < end && offset < stop))
        return match
      const tex = body.trim()
      if (open === '(') return `$${tex}$`
      const indent = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset)
      const lineEnd = text.indexOf('\n', end)
      const rest = text.slice(end, lineEnd < 0 ? undefined : lineEnd)
      return !indent.trim() && !rest.trim()
        ? `$$\n${indent}${tex}\n${indent}$$`
        : `$$${tex}$$`
    },
  )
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
