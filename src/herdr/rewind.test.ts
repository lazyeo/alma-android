import { describe, expect, it } from 'vitest'
import { AlmaHttpError } from '../relay/almaApi'
import {
  TunnelRequestTimeoutError,
  TunnelSessionLostError,
} from '../relay/tunnel'
import {
  defaultMode,
  parseRewindPoints,
  parseRewindPreview,
  parseRewindResult,
  rewindCacheKey,
  rewindErrorKey,
  rewindModeLabelKey,
  rewindModeNoteKey,
  type RewindPoint,
} from './rewind'

const point = (overrides: Partial<RewindPoint> = {}): RewindPoint => ({
  id: 'u1',
  text: 'Fix the parser',
  time: '2026-01-01T00:00:00Z',
  code: true,
  modes: ['both', 'conversation', 'code'],
  ...overrides,
})

const coded = (code: string, message = 'desktop message') =>
  Object.assign(new Error(message), { code })

describe('parseRewindPoints', () => {
  it('reads points and leaves images out when the message had none', () => {
    expect(
      parseRewindPoints({
        supported: true,
        conversation: true,
        code: true,
        agent: 'claude',
        points: [
          {
            id: 'u1',
            text: 'Fix the parser',
            time: '2026-01-01T00:00:00Z',
            code: true,
            modes: ['both', 'conversation', 'code'],
          },
          {
            id: 'u2',
            text: 'Look at this',
            time: '2026-01-01T00:01:00Z',
            images: ['shot.png'],
            code: false,
            modes: ['conversation'],
          },
        ],
      }),
    ).toEqual({
      supported: true,
      conversation: true,
      code: true,
      agent: 'claude',
      points: [
        point(),
        {
          id: 'u2',
          text: 'Look at this',
          time: '2026-01-01T00:01:00Z',
          images: ['shot.png'],
          code: false,
          modes: ['conversation'],
        },
      ],
    })
  })

  it('keeps the reason when rewind is unsupported', () => {
    expect(
      parseRewindPoints({
        supported: false,
        reason: 'pane_not_found',
        conversation: false,
        code: false,
        points: [],
      }),
    ).toEqual({
      supported: false,
      reason: 'pane_not_found',
      conversation: false,
      code: false,
      points: [],
    })
  })

  it('treats an error envelope as unsupported even if it says supported', () => {
    expect(
      parseRewindPoints({
        supported: true,
        conversation: true,
        code: false,
        points: [point()],
        error: { code: 'failed', message: 'boom' },
      }),
    ).toMatchObject({ supported: false, reason: 'failed' })
    expect(parseRewindPoints({ error: {} })).toMatchObject({
      supported: false,
      reason: 'failed',
    })
  })

  it('drops unknown modes and malformed points', () => {
    const parsed = parseRewindPoints({
      supported: true,
      conversation: true,
      code: false,
      points: [
        { id: 'u1', modes: ['conversation', 'teleport', 'conversation'] },
        { text: 'no id', modes: ['both'] },
        { id: '', modes: ['both'] },
        'u3',
        null,
      ],
    })
    expect(parsed.points).toEqual([
      { id: 'u1', text: '', time: '', code: false, modes: ['conversation'] },
    ])
  })

  it('reads the old-desktop marker and non-objects as unsupported', () => {
    expect(
      parseRewindPoints({ supported: false, reason: 'unsupported_endpoint' }),
    ).toEqual({
      supported: false,
      reason: 'unsupported_endpoint',
      conversation: false,
      code: false,
      points: [],
    })
    expect(parseRewindPoints('nope')).toMatchObject({ supported: false })
    expect(parseRewindPoints(null)).toMatchObject({ supported: false })
  })
})

describe('parseRewindPreview', () => {
  it('reads counts and caps paths at five', () => {
    expect(
      parseRewindPreview({
        changes: {
          files: 7,
          insertions: 12,
          deletions: 3,
          paths: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'],
        },
      }),
    ).toEqual({
      files: 7,
      insertions: 12,
      deletions: 3,
      paths: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'],
    })
  })

  it('answers null without a snapshot or a usable count', () => {
    expect(parseRewindPreview({ changes: null })).toBeNull()
    expect(parseRewindPreview({})).toBeNull()
    expect(parseRewindPreview({ changes: { files: 'two' } })).toBeNull()
    expect(parseRewindPreview(undefined)).toBeNull()
  })

  it('defaults missing counts and drops non-string paths', () => {
    expect(
      parseRewindPreview({ changes: { files: 1, paths: ['a.ts', 2, ''] } }),
    ).toEqual({ files: 1, insertions: 0, deletions: 0, paths: ['a.ts'] })
  })
})

describe('parseRewindResult', () => {
  it('reads the rewound message, counts and new session', () => {
    expect(
      parseRewindResult({
        ok: true,
        text: 'Fix the parser',
        images: ['shot.png'],
        conversation: true,
        code: true,
        files: 3,
        session_id: 'session-2',
      }),
    ).toEqual({
      text: 'Fix the parser',
      images: ['shot.png'],
      conversation: true,
      code: true,
      files: 3,
      sessionId: 'session-2',
    })
  })

  it('tolerates a bare answer', () => {
    expect(parseRewindResult({ ok: true })).toEqual({
      text: '',
      images: [],
      conversation: false,
      code: false,
    })
    expect(parseRewindResult(undefined)).toMatchObject({ text: '' })
  })
})

describe('rewindErrorKey', () => {
  it.each([
    ['agent_busy', 'agents.rewind.error.agentBusy', 'stop'],
    ['no_checkpoint', 'agents.rewind.error.noCheckpoint', 'refreshPoints'],
    [
      'unsupported_agent',
      'agents.rewind.error.unsupportedAgent',
      'refreshPoints',
    ],
    ['unsupported', 'agents.rewind.error.unsupported', 'hide'],
    ['pane_not_found', 'agents.rewind.error.paneNotFound', 'reload'],
    ['message_not_found', 'agents.rewind.error.messageNotFound', 'reload'],
    ['rewind_failed', 'agents.rewind.error.failed', 'none'],
    ['herdr_unavailable', 'agents.rewind.error.unavailable', 'none'],
  ])('maps %s', (code, key, followUp) => {
    expect(rewindErrorKey(coded(code))).toMatchObject({ key, followUp })
  })

  it('keeps the desktop explanation only for rewind_failed', () => {
    expect(rewindErrorKey(coded('rewind_failed', 'fork failed'))).toEqual({
      key: 'agents.rewind.error.failed',
      followUp: 'none',
      detail: 'fork failed',
    })
    expect(rewindErrorKey(coded('agent_busy'))).not.toHaveProperty('detail')
  })

  it('maps a 502 without a code to Herdr unavailable', () => {
    expect(
      rewindErrorKey(new AlmaHttpError('bad gateway', 502, 'Bad Gateway')),
    ).toEqual({ key: 'agents.rewind.error.unavailable', followUp: 'none' })
  })

  it('hides rewind on a desktop without the route', () => {
    expect(
      rewindErrorKey(new AlmaHttpError('not found', 404, 'Not Found')),
    ).toEqual({
      key: 'agents.rewind.error.unsupportedEndpoint',
      followUp: 'hide',
    })
  })

  it.each([
    ['a timeout', new TunnelRequestTimeoutError(120)],
    ['a lost session', new TunnelSessionLostError('lost')],
    ['an abort', Object.assign(new Error('aborted'), { name: 'AbortError' })],
  ])('asks to verify after %s', (_label, error) => {
    expect(rewindErrorKey(error)).toEqual({
      key: 'agents.rewind.error.outcomeUnknown',
      followUp: 'verify',
    })
  })

  it('falls back to a generic failure', () => {
    expect(rewindErrorKey(coded('bad_request'))).toEqual({
      key: 'agents.rewind.error.failed',
      followUp: 'none',
    })
    expect(rewindErrorKey('weird')).toMatchObject({ followUp: 'none' })
  })
})

describe('rewind modes', () => {
  it('labels each mode', () => {
    expect(rewindModeLabelKey('both', point(), 'claude')).toBe(
      'agents.rewind.mode.both',
    )
    expect(rewindModeLabelKey('conversation', point(), 'claude')).toBe(
      'agents.rewind.mode.conversation',
    )
    expect(rewindModeLabelKey('code', point(), 'claude')).toBe(
      'agents.rewind.mode.code',
    )
    expect(rewindModeNoteKey(point(), 'claude')).toBeUndefined()
  })

  it('does not promise code for agy without a snapshot', () => {
    const agy = point({ code: false, modes: ['both'] })
    expect(rewindModeLabelKey('both', agy, 'agy')).toBe(
      'agents.rewind.mode.agyConversation',
    )
    expect(rewindModeNoteKey(agy, 'agy')).toBe('agents.rewind.mode.agyNote')
    // With a snapshot, agy's `both` really does restore code.
    expect(
      rewindModeLabelKey('both', point({ modes: ['both', 'code'] }), 'agy'),
    ).toBe('agents.rewind.mode.both')
    expect(rewindModeLabelKey('both', agy, 'claude')).toBe(
      'agents.rewind.mode.both',
    )
  })

  it('defaults to both, else the first offered mode', () => {
    expect(defaultMode(point())).toBe('both')
    expect(defaultMode(point({ modes: ['conversation', 'code'] }))).toBe(
      'conversation',
    )
    expect(defaultMode(point({ modes: [] }))).toBeUndefined()
  })
})

describe('rewindCacheKey', () => {
  it('changes with the computer, pane, session and last item', () => {
    const base = rewindCacheKey(undefined, 'w1:p1', 's1', 'i9')
    expect(rewindCacheKey(undefined, 'w1:p1', 's1', 'i9')).toBe(base)
    expect(rewindCacheKey('0123456789abcdef', 'w1:p1', 's1', 'i9')).not.toBe(
      base,
    )
    expect(rewindCacheKey(undefined, 'w1:p2', 's1', 'i9')).not.toBe(base)
    expect(rewindCacheKey(undefined, 'w1:p1', 's2', 'i9')).not.toBe(base)
    expect(rewindCacheKey(undefined, 'w1:p1', 's1', 'i10')).not.toBe(base)
  })
})
