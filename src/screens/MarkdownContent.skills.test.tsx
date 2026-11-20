// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MarkdownContent } from './MarkdownContent'
import { MessageView } from '../messages/MessageView'
import type { MarkdownRenderOptions } from '../messages/PartView'

afterEach(cleanup)

const skills = new Set(['code-review', 'alma手机端迭代交付'])

const html = (text: string, skillNames?: ReadonlySet<string>) =>
  render(<MarkdownContent text={text} math={false} skillNames={skillNames} />)
    .container.innerHTML

const chips = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.ref-chip'), (chip) => ({
    name: chip.textContent,
    label: chip.getAttribute('aria-label'),
  }))

describe('skill tags in user markdown', () => {
  // The reproduction: without known skills the tag stays literal text, and a
  // tag alone on its line opens an HTML block that drops the paragraph.
  it('renders the raw tag while skill names are unknown', () => {
    expect(html('<code-review> hi')).toBe(
      '<div class="markdown-content"><p>&lt;code-review&gt; hi</p></div>',
    )
    expect(html('<alma手机端迭代交付> hi')).toBe(
      '<div class="markdown-content"><p>&lt;alma手机端迭代交付&gt; hi</p></div>',
    )
    expect(html('<code-review>\nplease review')).toBe(
      '<div class="markdown-content">&lt;code-review&gt;\nplease review</div>',
    )
  })

  it('renders known skill tags as chips', () => {
    for (const [text, name, rest] of [
      ['<code-review> hi', 'code-review', ' hi'],
      ['<alma手机端迭代交付> hi', 'alma手机端迭代交付', ' hi'],
      ['<code-review>\nplease review', 'code-review', '\nplease review'],
    ]) {
      const { container, unmount } = render(
        <MarkdownContent text={text} math={false} skillNames={skills} />,
      )
      const paragraph = container.querySelector('p')!
      expect(paragraph.textContent).toBe(`${name}${rest}`)
      expect(chips(container)).toEqual([{ name, label: `Skill: ${name}` }])
      expect(paragraph.querySelector('.ref-chip svg')).not.toBeNull()
      unmount()
    }
  })

  it('keeps unknown placeholders, code and spacing literal', () => {
    const { container } = render(
      <MarkdownContent
        text={'<code-review> bump <ver> then `<code-review> x` and <b>'}
        math={false}
        skillNames={skills}
      />,
    )
    expect(chips(container).map((chip) => chip.name)).toEqual(['code-review'])
    expect(container.querySelector('code')!.textContent).toBe('<code-review> x')
    expect(container.textContent).toBe(
      'code-review bump <ver> then <code-review> x and <b>',
    )
  })

  it('keeps tags in fenced code literal', () => {
    const { container } = render(
      <MarkdownContent
        text={'```\n<code-review> x\n```'}
        math={false}
        skillNames={skills}
      />,
    )
    expect(chips(container)).toEqual([])
    expect(container.textContent).toContain('<code-review> x')
  })
})

describe('MessageView skill tag option', () => {
  it('asks for skill chips on user text only', () => {
    const calls: [string, MarkdownRenderOptions | undefined][] = []
    const capabilities = {
      renderMarkdown: (text: string, options?: MarkdownRenderOptions) => {
        calls.push([text, options])
        return <p>{text}</p>
      },
    }
    for (const role of ['user', 'assistant'])
      render(
        <MessageView
          row={{
            id: role,
            message: { role, parts: [{ type: 'text', text: '<code-review>' }] },
          }}
          capabilities={capabilities}
        />,
      )
    expect(calls.map(([, options]) => options?.skillTags)).toEqual([
      true,
      undefined,
    ])
  })
})
