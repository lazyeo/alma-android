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
  expect(normalizeMathDelimiters('so \\[z^2\\] holds')).toBe('so $$z^2$$ holds')
  const code = '`\\(a\\)`\n\n```\n\\[b\\]\n```'
  expect(normalizeMathDelimiters(code)).toBe(code)
})

it('leaves escaped brackets that are not math alone', () => {
  for (const text of [
    'arr\\[0\\] and f\\(x\\)',
    '- \\[ \\] todo\n- \\[x\\] done',
    'literal \\\\(a\\\\)',
    'open \\( never closed\n\nnext \\)',
    'Pick \\[optional\\] args',
    '[see \\[1\\]](https://x.y) and \\[2\\].',
    'path C:\\(x86\\)\\bin',
    'cost \\(\\$5\\)',
  ])
    expect(normalizeMathDelimiters(text)).toBe(text)
})

it('converts each formula on its own, whatever comes before it', () => {
  expect(normalizeMathDelimiters('Let \\(x\\) be real.')).toBe(
    'Let $x$ be real.',
  )
  // A rejected opener (in code, unclosed, cut by a paragraph) skips only itself.
  expect(
    normalizeMathDelimiters('Use `\\(` in regex. Then \\(x^2\\) here.'),
  ).toBe('Use `\\(` in regex. Then $x^2$ here.')
  expect(normalizeMathDelimiters('Partial \\[ a+b\nmore \\(y\\)')).toBe(
    'Partial \\[ a+b\nmore $y$',
  )
  expect(
    normalizeMathDelimiters('Literal \\[ bracket\n\nNext \\(y\\) para.'),
  ).toBe('Literal \\[ bracket\n\nNext $y$ para.')
  // Adjacent formulas must not fuse into a `$$` run.
  expect(normalizeMathDelimiters('\\(a\\)\\(b\\)')).toBe('$a$ $b$')
})

it('keeps blockquote markers and table cells intact around \\[ \\] and \\( \\)', () => {
  expect(normalizeMathDelimiters('> \\[\n> a+b\n> \\]')).toBe(
    '> $$\n> a+b\n> $$',
  )
  // A bare | would end the GFM cell; \vert typesets the same bar.
  expect(normalizeMathDelimiters('| h |\n| --- |\n| \\(|x|\\) |')).toBe(
    '| h |\n| --- |\n| $\\vert x\\vert$ |',
  )
})

it('treats CJK or punctuation-ended spans, prose $words and autolinks as text', () => {
  expect(guardCurrency('费用$100，公式$x$')).toBe('费用\\$100，公式$x$')
  expect(guardCurrency('约$5（即$x$）')).toBe('约\\$5（即$x$）')
  expect(guardCurrency('Pay $5.$x$ is next')).toBe('Pay \\$5.$x$ is next')
  expect(guardCurrency('Set $HOME and $PATH first.')).toBe(
    'Set \\$HOME and $PATH first.',
  )
  expect(guardCurrency('padded $ x $ math')).toBe('padded $ x $ math')
  const link = '<https://x.com/p/$5-$10> and <b title="$5">b</b>'
  expect(guardCurrency(link)).toBe(link)
})
