import {
  AlmaHttpError,
  isRouteMissing,
  type MessageRow,
} from '../relay/almaApi'
import { canReact } from './messageReactions'

/** The message writes a thread can ask the desktop for. */
export type MessageEdit = 'branch' | 'delete'

/**
 * Branch and delete name a desktop row id, so they apply only to rows the
 * desktop has stored (not ones still sending or failed) and that sit on the
 * thread's own path (a sub-agent's rows are not in it, and would get a 404).
 * The row a turn is still writing is not settled yet: branching from it
 * would copy a partial reply, and deleting it races the generation.
 */
export function canEditOnDesktop(
  row: MessageRow,
  { streaming = false }: { streaming?: boolean } = {},
) {
  return !streaming && canReact(row) && !row.parentToolCallId
}

/**
 * The thread after a message row is deleted. The desktop removes one row
 * and re-links its children to the nearest earlier surviving row on the next
 * read; linking them to the deleted row's parent matches that for a thread's
 * linear path, so the list does not wait for a reload.
 */
export function withoutMessage(
  rows: MessageRow[],
  messageId: string,
): MessageRow[] {
  const deleted = rows.find((row) => row.id === messageId)
  if (!deleted) return rows
  const parentId = deleted.parentId ?? null
  return rows
    .filter((row) => row !== deleted)
    .map((row) => (row.parentId === messageId ? { ...row, parentId } : row))
}

/**
 * Rows deleted in this thread a moment ago. A snapshot read before the
 * desktop applied the delete (a load or resync already in flight) still
 * lists the row; filtering it out of what is committed afterwards keeps it
 * from coming back. The window only has to outlast one snapshot request.
 */
export function createDeletedRows({
  windowMs = 60_000,
  now = Date.now,
}: { windowMs?: number; now?: () => number } = {}) {
  const deletedAt = new Map<string, number>()
  const live = () => {
    const cutoff = now() - windowMs
    for (const [id, at] of deletedAt) if (at < cutoff) deletedAt.delete(id)
    return deletedAt
  }
  return {
    add(messageId: string) {
      deletedAt.set(messageId, now())
    },
    filter(rows: MessageRow[]): MessageRow[] {
      let next = rows
      for (const id of live().keys()) next = withoutMessage(next, id)
      return next
    },
  }
}

export type MessageEditFailure =
  { kind: 'unsupported' } | { kind: 'failed'; reason?: string }

/**
 * An older desktop has no such route (its catch-all 404), which the menu
 * then hides; any other failure is shown in the desktop's own words, never
 * with an HTTP status.
 */
export function messageEditFailure(error: unknown): MessageEditFailure {
  if (isRouteMissing(error)) return { kind: 'unsupported' }
  if (error instanceof AlmaHttpError) {
    const reason = jsonErrorText(error.body)
    return reason ? { kind: 'failed', reason } : { kind: 'failed' }
  }
  if (error instanceof Error && error.message)
    return { kind: 'failed', reason: error.message }
  return { kind: 'failed' }
}

function jsonErrorText(body: string | undefined) {
  try {
    const parsed = JSON.parse(body ?? '') as { error?: unknown } | null
    return typeof parsed?.error === 'string' && parsed.error.trim()
      ? parsed.error
      : undefined
  } catch {
    return undefined
  }
}

// Desktops found without a route this session. A restart asks again, so an
// update of the desktop app is picked up.
const unsupported = new Set<string>()

const unsupportedKey = (desktopId: string, edit: MessageEdit) =>
  JSON.stringify([desktopId, edit])

export function markMessageEditUnsupported(
  desktopId: string,
  edit: MessageEdit,
) {
  unsupported.add(unsupportedKey(desktopId, edit))
}

export function isMessageEditUnsupported(desktopId: string, edit: MessageEdit) {
  return unsupported.has(unsupportedKey(desktopId, edit))
}

export function resetMessageEditsForTests() {
  unsupported.clear()
}
