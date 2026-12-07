import { afterEach, describe, expect, it } from 'vitest'
import { AlmaHttpError, type MessageRow } from '../relay/almaApi'
import {
  canEditOnDesktop,
  createDeletedRows,
  isMessageEditUnsupported,
  markMessageEditUnsupported,
  messageEditFailure,
  resetMessageEditsForTests,
  withoutMessage,
} from './messageEdits'

function row(id: string, extra: Partial<MessageRow> = {}): MessageRow {
  return {
    id,
    threadId: 't1',
    message: { id: `m-${id}`, role: 'user', parts: [] },
    ...extra,
  }
}

describe('canEditOnDesktop', () => {
  it('allows rows the desktop has stored', () => {
    expect(canEditOnDesktop(row('r1'))).toBe(true)
  })

  it('refuses rows still sending or failed, which have no desktop id', () => {
    expect(
      canEditOnDesktop(
        row('r1', { metadata: { optimisticStatus: 'sending' } }),
      ),
    ).toBe(false)
    expect(
      canEditOnDesktop(row('r1', { metadata: { optimisticStatus: 'failed' } })),
    ).toBe(false)
  })

  it('refuses sub-agent rows, which are not on the thread path', () => {
    expect(canEditOnDesktop(row('r1', { parentToolCallId: 'call-1' }))).toBe(
      false,
    )
  })

  it('refuses the row the desktop is still generating', () => {
    expect(canEditOnDesktop(row('r1'), { streaming: true })).toBe(false)
    expect(canEditOnDesktop(row('r1'), { streaming: false })).toBe(true)
  })
})

describe('withoutMessage', () => {
  it('drops the row and links its children to its parent, as the desktop does', () => {
    const rows = [
      row('a'),
      row('b', { parentId: 'a' }),
      row('c', { parentId: 'b' }),
    ]
    expect(withoutMessage(rows, 'b')).toEqual([
      row('a'),
      row('c', { parentId: 'a' }),
    ])
  })

  it('returns the same array when the row is not there', () => {
    const rows = [row('a'), row('b', { parentId: 'a' })]
    expect(withoutMessage(rows, 'gone')).toBe(rows)
  })

  it('leaves a deleted first message’s children without a parent', () => {
    expect(
      withoutMessage([row('a'), row('b', { parentId: 'a' })], 'a'),
    ).toEqual([row('b', { parentId: null })])
  })
})

describe('messageEditFailure', () => {
  it('reads the catch-all 404 of an older desktop as unsupported', () => {
    const error = new AlmaHttpError(
      'DELETE /api/messages/r1 failed (404): ...',
      404,
      '{"error":"Route not found","path":"/api/messages/r1"}',
    )
    expect(messageEditFailure(error)).toEqual({ kind: 'unsupported' })
  })

  it('keeps the desktop’s own words for a real 404, without the status', () => {
    const error = new AlmaHttpError(
      'DELETE /api/messages/r1 failed (404): {"error":"Message not found"}',
      404,
      '{"error":"Message not found"}',
    )
    expect(messageEditFailure(error)).toEqual({
      kind: 'failed',
      reason: 'Message not found',
    })
  })

  it('gives no reason for an HTTP failure without a JSON message', () => {
    const error = new AlmaHttpError(
      'POST /api/threads/t1/branch failed (502): Bad gateway',
      502,
      'Bad gateway',
    )
    expect(messageEditFailure(error)).toEqual({ kind: 'failed' })
  })

  it('passes other errors’ messages through', () => {
    expect(messageEditFailure(new Error('Request timed out'))).toEqual({
      kind: 'failed',
      reason: 'Request timed out',
    })
    expect(messageEditFailure('boom')).toEqual({ kind: 'failed' })
  })
})

describe('unsupported memory', () => {
  afterEach(resetMessageEditsForTests)

  it('remembers per desktop and per action', () => {
    markMessageEditUnsupported('desk-1', 'branch')
    expect(isMessageEditUnsupported('desk-1', 'branch')).toBe(true)
    expect(isMessageEditUnsupported('desk-1', 'delete')).toBe(false)
    expect(isMessageEditUnsupported('desk-2', 'branch')).toBe(false)
  })
})

describe('createDeletedRows', () => {
  it('keeps a deleted row out of a snapshot that was read before the delete', () => {
    const deleted = createDeletedRows({ now: () => 0 })
    deleted.add('b')
    const stale = [
      row('a'),
      row('b', { parentId: 'a' }),
      row('c', { parentId: 'b' }),
    ]
    expect(deleted.filter(stale)).toEqual([
      row('a'),
      row('c', { parentId: 'a' }),
    ])
  })

  it('drops a late single-row update for a deleted message', () => {
    const deleted = createDeletedRows({ now: () => 0 })
    deleted.add('b')
    expect(deleted.filter([row('b', { parentId: 'a' })])).toEqual([])
  })

  it('returns the same array when nothing deleted is in it', () => {
    const deleted = createDeletedRows({ now: () => 0 })
    deleted.add('z')
    const rows = [row('a')]
    expect(deleted.filter(rows)).toBe(rows)
  })

  it('forgets a delete once the window has passed', () => {
    let now = 0
    const deleted = createDeletedRows({ windowMs: 1000, now: () => now })
    deleted.add('b')
    now = 1001
    const rows = [row('a'), row('b')]
    expect(deleted.filter(rows)).toBe(rows)
  })
})
