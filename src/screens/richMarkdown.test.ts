import { expect, it } from 'vitest'
import {
  guardCurrency,
  closedFence,
  normalizeMathDelimiters,
} from './richMarkdown'

it('keeps currency literal while preserving math and code', () => {
  expect(guardCurrency('Pay $5 and $10; $x + 1$; $2+2$')).toBe(
    'Pay \\$5 and \\$10; $x + 1$; $2+2$',
  )
  expect(guardCurrency('`$5`\n```js\n$5\n```\n$$x$$')).toBe(
    '`$5`\n```js\n$5\n```\n$$x$$',
  )
  expect(guardCurrency('Already \\$5')).toBe('Already \\$5')
})
it('only renders completed matching fences, including tilde fences', () => {
  expect(closedFence('```mermaid\ngraph TD\n```')).toBe(true)
  expect(closedFence('~~~mermaid\ngraph TD\n~~~')).toBe(true)
  expect(closedFence('```mermaid\ngraph TD')).toBe(false)
  expect(closedFence('````mermaid\ngraph TD\n```')).toBe(false)
})

it('preserves Markdown code contexts exactly while guarding surrounding currency', () => {
  const code = [
    '    echo "$1"',
    '    echo "$2"',
    '',
    '\techo "$3"',
    '',
    '>     echo "$4"',
    '',
    '- Shell:',
    '',
    '      echo "$5"',
    '',
    '``Use `$6` here`` and `multi\n$7`',
    '',
    '~~~sh',
    'echo "$8"',
    '~~~',
  ].join('\n')
  expect(guardCurrency(`${code}\n\nPay $9 and $10.`)).toBe(
    `${code}\n\nPay \\$9 and \\$10.`,
  )
  // Indentation alone does not start code inside an existing paragraph.
  expect(guardCurrency('Pay\n    $11 today.')).toBe('Pay\n    \\$11 today.')
})

it('keeps money literal but leaves digit-led formulas as math', () => {
  // Money: no closing $, a space before it, or a digit right after it.
  expect(guardCurrency('$5 and $10')).toBe('\\$5 and \\$10')
  expect(guardCurrency('It costs $1,000.')).toBe('It costs \\$1,000.')
  expect(guardCurrency('$5-$10 per seat')).toBe('\\$5-\\$10 per seat')
  expect(guardCurrency('$5, or $x$')).toBe('\\$5, or $x$')
  expect(guardCurrency('US$5 and US$6')).toBe('US\\$5 and US\\$6')
  // Formulas: a closed span with no space before the closing $.
  expect(guardCurrency('取 $15$ 和 $1,1,1$')).toBe('取 $15$ 和 $1,1,1$')
  expect(guardCurrency('$(1/3,0,1/4)$ and $x$')).toBe('$(1/3,0,1/4)$ and $x$')
  // A formula's closing $ is not the start of an amount.
  expect(guardCurrency('$x$5 and $y$')).toBe('$x$5 and $y$')
  expect(guardCurrency('$$\n5$ = x\n$$ then $5')).toBe(
    '$$\n5$ = x\n$$ then \\$5',
  )
})

it('turns \\( \\) and \\[ \\] into dollar math outside code', () => {
  expect(normalizeMathDelimiters('取 \\( \\hat n \\) 方向')).toBe(
    '取 $\\hat n$ 方向',
  )
  expect(normalizeMathDelimiters('平均后\n\\[\nx^2\n\\]\n结束')).toBe(
    '平均后\n$$\nx^2\n$$\n结束',
  )
  // Keeps list indentation so the block stays inside the item.
  expect(normalizeMathDelimiters('- a\n  \\[ y \\]')).toBe(
    '- a\n  $$\n  y\n  $$',
  )
  // Mid-sentence display math stays in the sentence.
  expect(normalizeMathDelimiters('so \\[z\\] holds')).toBe('so $$z$$ holds')
  const code = '`\\(a\\)`\n\n```\n\\[b\\]\n```'
  expect(normalizeMathDelimiters(code)).toBe(code)
})

it('leaves escaped brackets that are not math alone', () => {
  for (const text of [
    'arr\\[0\\] and f\\(x\\)',
    '- \\[ \\] todo\n- \\[x\\] done',
    'literal \\\\(a\\\\)',
    'open \\( never closed\n\nnext \\)',
  ])
    expect(normalizeMathDelimiters(text)).toBe(text)
})
