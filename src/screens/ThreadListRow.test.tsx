// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Thread, Workspace } from '../relay'
import { CompactProjectThread, ThreadRowContent } from './ThreadListRow'

const styles = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8')

const thread = {
  id: 't1',
  title: 'A long thread title that needs the full width of a narrow list',
  workspaceId: 'w1',
  updatedAt: new Date().toISOString(),
} as Thread
const workspaces = [{ id: 'w1', name: 'Alpha' }] as Workspace[]

afterEach(cleanup)

describe('ThreadRowContent', () => {
  it('gives the title its own line and moves time and marks to the meta line', () => {
    const { container } = render(
      <ThreadRowContent
        thread={thread}
        workspaces={workspaces}
        indicators={{
          statuses: [],
          pendingTodoDone: false,
          primaryMark: 'unread',
        }}
      />,
    )
    const copy = container.querySelector('.thread-copy')!
    const title = copy.firstElementChild!
    expect(title.tagName).toBe('H2')
    expect(title.textContent).toBe(thread.title)
    const meta = copy.querySelector('.thread-secondary')!
    expect(meta.querySelector('.thread-project')?.textContent).toBe('Alpha')
    expect(meta.querySelector('time')).not.toBeNull()
    expect(meta.querySelector('.unread-dot')).not.toBeNull()
  })

  it('clamps thread titles to two lines', () => {
    expect(styles).toMatch(
      /\.thread-copy h2 \{[^}]*display: -webkit-box;[^}]*-webkit-line-clamp: 2;/s,
    )
    expect(styles).not.toContain('.thread-title-row')
  })
})

describe('CompactProjectThread', () => {
  it('keeps the title first and puts time on a second line', () => {
    const { container } = render(
      <CompactProjectThread
        thread={thread}
        selected={false}
        needsResponse
        onOpen={() => undefined}
      />,
    )
    const row = container.querySelector('.project-thread-row')!
    expect(row.firstElementChild?.textContent).toBe(thread.title)
    expect(row.querySelector('.project-thread-meta time')).not.toBeNull()
    expect(styles).toMatch(
      /\.project-thread-row \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s,
    )
    expect(styles).toMatch(
      /\.project-thread-row > span:first-child \{[^}]*-webkit-line-clamp: 2;/s,
    )
  })
})
