import type { MessagePart, MessageRow } from '../relay'
import { messageText } from './messageParts'
import { t } from '../i18n/runtime'

export type OptimisticStatus = 'pending' | 'failed'

export interface PendingAssistant {
  threadId: string
  sentAt: number
  phase?: { kind: 'memory' | 'skill'; message: string }
}

export interface OptimisticThreadState {
  rows: MessageRow[]
  pending?: PendingAssistant
}

export type OptimisticThreadAction =
  | {
      type: 'sent'
      threadId: string
      messageId: string
      parts: MessagePart[]
      sentAt: number
      replaceMessageId?: string
      showPendingAssistant?: boolean
    }
  | {
      type: 'message_added'
      row: MessageRow
      interrupted?: ReadonlySet<string>
    }
  | { type: 'generation_error'; error: string }
  | {
      type: 'sends_failed'
      messageIds: string[]
      error: string
      /** The same read found no turn running on the desktop. */
      desktopIdle: boolean
    }
  | { type: 'discard_optimistic'; messageId: string }
  | { type: 'generating_open'; threadId: string; startedAt: number }
  | {
      type: 'phase'
      phase: { kind: 'memory' | 'skill'; message: string }
    }
  | { type: 'assistant_started' }
  | { type: 'sync_rows'; rows: MessageRow[]; interrupted?: ReadonlySet<string> }
  | { type: 'generation_finished' }
  | { type: 'desktop_idle'; now: number }

/**
 * Desktop stores a sent message slightly before it marks the thread
 * generating, so an "idle" read this soon after a send may be a turn that is
 * still starting.
 */
export const DESKTOP_IDLE_GRACE_MS = 10_000

export function createOptimisticThreadState(
  rows: MessageRow[],
): OptimisticThreadState {
  return { rows }
}

export function optimisticUserRow(
  threadId: string,
  messageId: string,
  parts: MessagePart[],
  sentAt: number,
  status: OptimisticStatus = 'pending',
): MessageRow {
  return {
    id: `optimistic:${messageId}`,
    threadId,
    message: { id: messageId, role: 'user', parts },
    timestamp: sentAt,
    createdAt: sentAt,
    updatedAt: sentAt,
    metadata: { optimisticStatus: status },
  }
}

/** Ids of sent messages the desktop has not stored yet. */
export function unconfirmedSendIds(rows: MessageRow[]): string[] {
  return rows
    .filter(
      (row) =>
        row.id.startsWith('optimistic:') &&
        row.metadata?.optimisticStatus === 'pending',
    )
    .map((row) => row.message.id)
}

export function retryOptimisticRow(row: MessageRow) {
  return optimisticUserRow(
    row.threadId,
    row.message.id,
    row.message.parts,
    Date.now(),
  )
}

function sameUserMessage(
  left: MessageRow,
  right: MessageRow,
  interrupted?: ReadonlySet<string>,
) {
  if (left.message.role !== 'user' || right.message.role !== 'user')
    return false
  if (storedSendMatches(left.message.id, right)) return true
  return (
    !interrupted?.has(left.message.id) &&
    left.metadata?.optimisticStatus === 'pending' &&
    messageText(left.message.parts) === messageText(right.message.parts)
  )
}

function upsertServerRow(
  rows: MessageRow[],
  row: MessageRow,
  interrupted?: ReadonlySet<string>,
) {
  const duplicate = rows.findIndex(
    (current) =>
      current.id === row.id || sameUserMessage(current, row, interrupted),
  )
  if (duplicate < 0) return [...rows, row]
  const next = [...rows]
  next[duplicate] = row
  return next.filter(
    (current, index) =>
      index === duplicate ||
      !(current.id === row.id || sameUserMessage(current, row, interrupted)),
  )
}

function assistantHasContent(rows: MessageRow[]) {
  const lastRoot = [...rows].reverse().find((row) => !row.parentToolCallId)
  return (
    lastRoot?.message.role === 'assistant' &&
    lastRoot.message.parts.some(
      (part) =>
        Boolean(part.text) ||
        part.type.startsWith('tool-') ||
        part.type === 'dynamic-tool',
    )
  )
}

export function storedSendMatches(messageId: string, row: MessageRow) {
  return (
    row.message.role === 'user' &&
    (row.message.id === messageId ||
      row.id === messageId ||
      row.metadata?.optimisticId === messageId)
  )
}

function syncFetchedRows(
  current: MessageRow[],
  fetched: MessageRow[],
  interrupted?: ReadonlySet<string>,
) {
  const optimistic = current.filter((row) => row.id.startsWith('optimistic:'))
  return optimistic.reduce((rows, row) => {
    const id = row.message.id
    const stored = fetched.some((serverRow) =>
      interrupted?.has(id)
        ? storedSendMatches(id, serverRow)
        : sameUserMessage(row, serverRow),
    )
    return stored ? rows : [...rows, row]
  }, fetched)
}

export function optimisticThreadReducer(
  state: OptimisticThreadState,
  action: OptimisticThreadAction,
): OptimisticThreadState {
  if (action.type === 'sent') {
    const row = optimisticUserRow(
      action.threadId,
      action.messageId,
      action.parts,
      action.sentAt,
    )
    if (action.replaceMessageId && row.metadata)
      row.metadata.optimisticReplaceMessageId = action.replaceMessageId
    const replaceIndex = action.replaceMessageId
      ? state.rows.findIndex(
          (current) => current.id === action.replaceMessageId,
        )
      : -1
    const existingOptimistic = state.rows.findIndex(
      (current) => current.message.id === action.messageId,
    )
    return {
      rows:
        existingOptimistic >= 0
          ? state.rows.map((current, index) =>
              index === existingOptimistic ? row : current,
            )
          : replaceIndex < 0
            ? [...state.rows, row]
            : [...state.rows.slice(0, replaceIndex), row],
      pending:
        action.showPendingAssistant === false
          ? state.pending
          : {
              threadId: action.threadId,
              sentAt: action.sentAt,
              phase: undefined,
            },
    }
  }

  if (action.type === 'message_added') {
    return {
      rows: upsertServerRow(state.rows, action.row, action.interrupted),
      pending:
        action.row.message.role === 'assistant' &&
        action.row.message.parts.length > 0
          ? undefined
          : state.pending,
    }
  }

  if (action.type === 'discard_optimistic') {
    return {
      rows: state.rows.filter(
        (row) =>
          !(
            row.id.startsWith('optimistic:') &&
            row.message.id === action.messageId
          ),
      ),
      pending: undefined,
    }
  }

  if (action.type === 'generation_error') {
    return {
      rows: state.rows.map((row) =>
        row.metadata?.optimisticStatus === 'pending'
          ? {
              ...row,
              metadata: {
                ...row.metadata,
                optimisticStatus: 'failed' satisfies OptimisticStatus,
                optimisticError: action.error,
              },
            }
          : row,
      ),
      pending: undefined,
    }
  }

  // Specific sends were never stored on the desktop (see PendingSends);
  // other pending rows and the reply in progress are left alone.
  if (action.type === 'sends_failed') {
    const failed = new Set(action.messageIds)
    const rows = state.rows.map((row) =>
      row.metadata?.optimisticStatus === 'pending' && failed.has(row.message.id)
        ? {
            ...row,
            metadata: {
              ...row.metadata,
              optimisticStatus: 'failed' satisfies OptimisticStatus,
              optimisticError: action.error,
            },
          }
        : row,
    )
    // With nothing left on its way and no turn running, the Thinking
    // placeholder for the lost send would never clear.
    const waiting = action.desktopIdle && !unconfirmedSendIds(rows).length
    return { rows, pending: waiting ? undefined : state.pending }
  }

  if (action.type === 'generating_open') {
    if (assistantHasContent(state.rows) || state.pending) return state
    return {
      ...state,
      pending: {
        threadId: action.threadId,
        sentAt: action.startedAt,
        phase: undefined,
      },
    }
  }

  if (action.type === 'sync_rows') {
    const rows = syncFetchedRows(state.rows, action.rows, action.interrupted)
    return {
      rows,
      pending: assistantHasContent(rows) ? undefined : state.pending,
    }
  }

  if (action.type === 'phase') {
    return state.pending
      ? { ...state, pending: { ...state.pending, phase: action.phase } }
      : state
  }

  // A catch-up (reconnect load or generating_snapshot) found no generation:
  // the turn ended while we were not listening, so its end events are gone.
  if (action.type === 'desktop_idle') {
    if (!state.pending) return state
    const unsent = state.rows.some(
      (row) => row.metadata?.optimisticStatus === 'pending',
    )
    if (unsent || action.now - state.pending.sentAt < DESKTOP_IDLE_GRACE_MS)
      return state
    return { ...state, pending: undefined }
  }

  if (
    action.type === 'assistant_started' ||
    action.type === 'generation_finished'
  ) {
    return { ...state, pending: undefined }
  }

  return state
}

export function pendingStatusText(
  pending: PendingAssistant | undefined,
  now: number,
) {
  if (!pending) return ''
  if (pending.phase?.message) return pending.phase.message
  return t('message.activity.thinkingFor', {
    seconds: Math.max(0, Math.floor((now - pending.sentAt) / 1000)),
  })
}

export function phaseFromProgressEvent(
  type: string,
  data: unknown,
): PendingAssistant['phase'] | undefined {
  const value = data as { message?: unknown; stage?: unknown } | undefined
  if (type === 'memory_retrieval_progress') {
    return {
      kind: 'memory',
      message:
        typeof value?.message === 'string' && value.message.trim()
          ? value.message
          : t('message.activity.memories'),
    }
  }
  if (type === 'skill_analysis_progress') {
    return {
      kind: 'skill',
      message:
        typeof value?.message === 'string' && value.message.trim()
          ? value.message
          : t('message.activity.skills'),
    }
  }
  return undefined
}
