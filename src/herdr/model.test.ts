import { describe, expect, it } from 'vitest'
import {
  agentListFromSnapshot,
  parseBlockedPrompt,
  shouldNotifyAgentStatus,
  type HerdrSnapshot,
} from './model'

const snapshot: HerdrSnapshot = {
  version: '0.9.5',
  protocol: 22,
  workspaces: [
    { workspace_id: 'w1', label: 'App' },
    { workspace_id: 'w2', label: 'Site' },
  ],
  tabs: [
    { tab_id: 't1', workspace_id: 'w1', label: 'Build' },
    { tab_id: 't2', workspace_id: 'w1', label: 'Review' },
  ],
  panes: [
    {
      pane_id: 'p1',
      workspace_id: 'w1',
      tab_id: 't1',
      agent: 'codex',
      agent_session: { agent: 'claude', kind: 'id', value: 'session-1' },
      agent_status: 'working',
      terminal_title_stripped: 'Implement transport',
      turn_title: '  Add latest task titles  ',
    },
    {
      pane_id: 'p2',
      workspace_id: 'w1',
      tab_id: 't2',
      agent: 'codex',
      agent_status: 'blocked',
      terminal_title_stripped: 'Approve tests',
    },
    {
      pane_id: 'p3',
      workspace_id: 'w2',
      tab_id: 't3',
      agent_status: 'unknown',
    },
  ],
}

describe('agentListFromSnapshot', () => {
  it('groups agent panes by workspace and puts blocked panes first', () => {
    expect(agentListFromSnapshot(snapshot)).toEqual([
      {
        id: 'w1',
        label: 'App',
        panes: [
          expect.objectContaining({
            id: 'p2',
            agent: 'codex',
            status: 'blocked',
          }),
          expect.objectContaining({
            id: 'p1',
            agent: 'codex',
            sessionAgent: 'claude',
            status: 'working',
            turnTitle: 'Add latest task titles',
          }),
        ],
      },
    ])
  })

  it('carries the sleeping flag independently of idle status', () => {
    const workspaces = agentListFromSnapshot({
      panes: [{ ...snapshot.panes![0], agent_status: 'idle', sleeping: true }],
    })
    expect(workspaces[0].panes[0]).toMatchObject({
      status: 'idle',
      sleeping: true,
    })
  })

  it('ignores invalid task titles and caps long ones', () => {
    const longTitle = `  ${'x'.repeat(140)}  `
    const panes = agentListFromSnapshot({
      workspaces: [{ workspace_id: 'w1', label: 'App' }],
      panes: [
        {
          pane_id: 'long',
          workspace_id: 'w1',
          agent: 'claude',
          turn_title: longTitle,
        },
        {
          pane_id: 'empty',
          workspace_id: 'w1',
          agent: 'claude',
          turn_title: '   ',
        },
        {
          pane_id: 'invalid',
          workspace_id: 'w1',
          agent: 'claude',
          turn_title: 42,
        },
      ],
    })[0].panes

    expect(panes[0].turnTitle).toBe('x'.repeat(120))
    expect(panes[1].turnTitle).toBeUndefined()
    expect(panes[2].turnTitle).toBeUndefined()
  })
})

describe('parseBlockedPrompt', () => {
  const menu = [
    'Run this command?',
    '  1. Yes, run command',
    "  2. Yes, and always allow in this conversation for commands that start with 'ioreg'",
    '     and keep using this permission until the conversation ends',
    "  3. Yes, and always allow for commands that start with 'ioreg' (Persist to",
    '     settings.json)',
    '  4. No, cancel',
  ]

  it.each([0, 1, 2, 3])(
    'extracts every wrapped option with the cursor on option %i',
    (selectedIndex) => {
      const lines = menu.map((line, index) =>
        index === [1, 2, 4, 6][selectedIndex] ? `❯ ${line.trim()}` : line,
      )
      expect(parseBlockedPrompt(lines.join('\n'))).toEqual({
        question: 'Run this command?',
        options: [
          { number: 1, label: 'Yes, run command' },
          {
            number: 2,
            label:
              "Yes, and always allow in this conversation for commands that start with 'ioreg' and keep using this permission until the conversation ends",
          },
          {
            number: 3,
            label:
              "Yes, and always allow for commands that start with 'ioreg' (Persist to settings.json)",
          },
          { number: 4, label: 'No, cancel' },
        ],
        selectedIndex,
        allow: { key: '1', label: 'Yes, run command' },
        deny: { key: '4', label: 'No, cancel' },
      })
    },
  )

  it.each(['❯', '>', '›', '▶', '→'])(
    'supports the %s cursor marker',
    (cursor) => {
      expect(
        parseBlockedPrompt(
          menu
            .map((line, index) =>
              index === 2 ? `${cursor} ${line.trim()}` : line,
            )
            .join('\n'),
        )?.selectedIndex,
      ).toBe(1)
    },
  )

  it('accepts menu chrome and rejects a single-option prompt', () => {
    expect(
      parseBlockedPrompt(`│ Delete the file? │\n│ 1. Yes │\n│ > 2. No │`),
    ).toMatchObject({
      question: 'Delete the file?',
      options: [
        { number: 1, label: 'Yes' },
        { number: 2, label: 'No' },
      ],
      selectedIndex: 1,
    })
    expect(parseBlockedPrompt('Continue?\n1. Yes')).toBeNull()
  })
})

describe('shouldNotifyAgentStatus', () => {
  it('notifies for blocked or done-after-working unless muted or viewed', () => {
    const base = { workspaceId: 'w1', muted: false, viewingPane: false }
    expect(
      shouldNotifyAgentStatus({ ...base, from: 'working', to: 'blocked' }),
    ).toBe(true)
    expect(
      shouldNotifyAgentStatus({ ...base, from: 'working', to: 'done' }),
    ).toBe(true)
    expect(shouldNotifyAgentStatus({ ...base, from: 'idle', to: 'done' })).toBe(
      false,
    )
    expect(
      shouldNotifyAgentStatus({
        ...base,
        from: 'working',
        to: 'blocked',
        muted: true,
      }),
    ).toBe(false)
    expect(
      shouldNotifyAgentStatus({
        ...base,
        from: 'working',
        to: 'blocked',
        viewingPane: true,
      }),
    ).toBe(false)
  })
})

describe('mergeChatItems', () => {
  it('deduplicates live items and preserves transcript order across paging', async () => {
    const { mergeChatItems } = await import('./model')
    const current = [
      { id: '2', kind: 'assistant', text: 'second' },
      { id: '3', kind: 'assistant', text: 'third' },
    ]
    expect(
      mergeChatItems(
        current,
        [
          { id: '1', kind: 'user', text: 'first' },
          { id: '2', kind: 'assistant', text: 'second updated' },
        ],
        'prepend',
      ),
    ).toEqual([
      { id: '1', kind: 'user', text: 'first' },
      { id: '2', kind: 'assistant', text: 'second updated' },
      { id: '3', kind: 'assistant', text: 'third' },
    ])
    expect(
      mergeChatItems(
        current,
        [
          { id: '3', kind: 'assistant', text: 'third updated' },
          { id: '4', kind: 'tool', text: 'fourth' },
        ],
        'append',
      ),
    ).toEqual([
      { id: '2', kind: 'assistant', text: 'second' },
      { id: '3', kind: 'assistant', text: 'third updated' },
      { id: '4', kind: 'tool', text: 'fourth' },
    ])
  })
})
