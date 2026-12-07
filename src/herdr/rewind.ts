/**
 * Herdr rewind (desktop 0.4.1363+): undo a coding agent's conversation, its
 * files, or both, back to before one of the user's messages.
 *
 * - `GET /api/herdr/rewind/points?pane=` lists the user messages a pane can
 *   rewind to; each point's `id` is the Herdr chat item id.
 * - `GET /api/herdr/rewind/preview?pane=&message=` counts what a code rewind
 *   would change.
 * - `POST /api/herdr/rewind {pane_id, message_id, mode}` restarts the agent on
 *   a trimmed session and answers with the rewound message for the draft.
 *
 * The desktop answers failures as a 200 `{error:{code,message}}` envelope
 * (502 only for `herdr_unavailable`). Parsers here never throw: a malformed
 * body degrades to "nothing to rewind" rather than a broken menu.
 */
import type { MessageKey } from '../i18n'
import { AlmaHttpError, isUnsupportedEndpoint } from '../relay/almaApi'
import {
  TunnelRequestTimeoutError,
  TunnelSessionLostError,
} from '../relay/tunnel'

export type RewindMode = 'both' | 'conversation' | 'code'

export interface RewindPoint {
  /** The Herdr chat `kind:'user'` item id. */
  id: string
  text: string
  time: string
  /** Present only when the message had images (file names from the transcript). */
  images?: unknown[]
  /** A code snapshot exists from before this message. */
  code: boolean
  modes: RewindMode[]
}

export interface RewindPoints {
  supported: boolean
  /**
   * Why rewind is unsupported, e.g. `pane_not_found`, `remote`, `failed`,
   * or `unsupported_endpoint` for a desktop without the rewind routes.
   */
  reason?: string
  /** The agent can rewind its conversation. */
  conversation: boolean
  /** The pane's folder has code snapshots. */
  code: boolean
  agent?: string
  points: RewindPoint[]
}

export interface RewindChanges {
  files: number
  insertions: number
  deletions: number
  /** At most `MAX_PREVIEW_PATHS`; `files` keeps the full count. */
  paths: string[]
}

/** `null`: no snapshot before this message, so files would not change. */
export type RewindPreview = RewindChanges | null

export interface RewindResult {
  /** The rewound user message, to put back in the composer. */
  text: string
  images: unknown[]
  conversation: boolean
  code: boolean
  /** Files restored, when code was rewound. */
  files?: number
  /** The agent's new session after the restart. */
  sessionId?: string
}

const MODES: readonly RewindMode[] = ['both', 'conversation', 'code']
export const MAX_PREVIEW_PATHS = 5

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined

function parseModes(value: unknown): RewindMode[] {
  if (!Array.isArray(value)) return []
  return MODES.filter((mode) => value.includes(mode))
}

function parsePoint(value: unknown): RewindPoint | undefined {
  const point = record(value)
  if (!point || typeof point.id !== 'string' || !point.id) return undefined
  return {
    id: point.id,
    text: typeof point.text === 'string' ? point.text : '',
    time: typeof point.time === 'string' ? point.time : '',
    ...(Array.isArray(point.images) && point.images.length
      ? { images: point.images }
      : {}),
    code: point.code === true,
    modes: parseModes(point.modes),
  }
}

export function parseRewindPoints(json: unknown): RewindPoints {
  const body = record(json)
  if (!body)
    return {
      supported: false,
      reason: 'failed',
      conversation: false,
      code: false,
      points: [],
    }
  const error = record(body.error)
  const reason =
    error !== undefined
      ? typeof error.code === 'string'
        ? error.code
        : 'failed'
      : typeof body.reason === 'string'
        ? body.reason
        : undefined
  const points = Array.isArray(body.points)
    ? body.points.flatMap((value) => parsePoint(value) ?? [])
    : []
  return {
    // An error envelope can still say `supported: true`; trust the error.
    supported: body.supported === true && error === undefined,
    ...(reason ? { reason } : {}),
    conversation: body.conversation === true,
    code: body.code === true,
    ...(typeof body.agent === 'string' && body.agent
      ? { agent: body.agent }
      : {}),
    points,
  }
}

export function parseRewindPreview(json: unknown): RewindPreview {
  const changes = record(record(json)?.changes)
  const files = count(changes?.files)
  if (!changes || files === undefined) return null
  return {
    files,
    insertions: count(changes.insertions) ?? 0,
    deletions: count(changes.deletions) ?? 0,
    paths: Array.isArray(changes.paths)
      ? changes.paths
          .filter((path): path is string => typeof path === 'string' && !!path)
          .slice(0, MAX_PREVIEW_PATHS)
      : [],
  }
}

export function parseRewindResult(json: unknown): RewindResult {
  const body = record(json) ?? {}
  const files = count(body.files)
  return {
    text: typeof body.text === 'string' ? body.text : '',
    images: Array.isArray(body.images) ? body.images : [],
    conversation: body.conversation === true,
    code: body.code === true,
    ...(files !== undefined ? { files } : {}),
    ...(typeof body.session_id === 'string' && body.session_id
      ? { sessionId: body.session_id }
      : {}),
  }
}

/**
 * What the rewind UI does after a failure:
 * - `stop`: offer the existing stop control (the agent is working);
 * - `refreshPoints`: reload points, the offered modes were stale;
 * - `reload`: reload the chat and points, the pane or message is gone;
 * - `hide`: rewind is not available here, remove the entry;
 * - `verify`: the outcome is unknown, reread chat and points before saying
 *   anything, and never resend the POST on its own;
 * - `none`: show the message and keep the draft.
 */
export type RewindFollowUp =
  'stop' | 'refreshPoints' | 'reload' | 'hide' | 'verify' | 'none'

export interface RewindFailure {
  key: MessageKey
  followUp: RewindFollowUp
  /** The desktop's own explanation, shown for `rewind_failed`. */
  detail?: string
}

const failures: Record<string, Omit<RewindFailure, 'detail'>> = {
  agent_busy: { key: 'agents.rewind.error.agentBusy', followUp: 'stop' },
  no_checkpoint: {
    key: 'agents.rewind.error.noCheckpoint',
    followUp: 'refreshPoints',
  },
  unsupported_agent: {
    key: 'agents.rewind.error.unsupportedAgent',
    followUp: 'refreshPoints',
  },
  unsupported: { key: 'agents.rewind.error.unsupported', followUp: 'hide' },
  pane_not_found: {
    key: 'agents.rewind.error.paneNotFound',
    followUp: 'reload',
  },
  message_not_found: {
    key: 'agents.rewind.error.messageNotFound',
    followUp: 'reload',
  },
  rewind_failed: { key: 'agents.rewind.error.failed', followUp: 'none' },
  // The same words every other Herdr action shows when Herdr is down; the
  // chat itself has no separate offline state to switch to.
  herdr_unavailable: {
    key: 'agents.recovery.unavailable',
    followUp: 'none',
  },
}

export function rewindErrorKey(error: unknown): RewindFailure {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined
  const known = typeof code === 'string' ? failures[code] : undefined
  if (known) {
    const message = error instanceof Error ? error.message.trim() : ''
    return code === 'rewind_failed' && message
      ? { ...known, detail: message }
      : known
  }
  if (error instanceof AlmaHttpError && error.status === 502)
    return failures.herdr_unavailable!
  if (isUnsupportedEndpoint(error))
    return { key: 'agents.rewind.error.unsupportedEndpoint', followUp: 'hide' }
  // The request's own retry already ran under the same idempotency key; the
  // desktop may still have rewound, so look before telling the user anything.
  if (
    error instanceof TunnelRequestTimeoutError ||
    error instanceof TunnelSessionLostError ||
    (error instanceof Error && error.name === 'AbortError')
  )
    return { key: 'agents.rewind.error.outcomeUnknown', followUp: 'verify' }
  return { key: 'agents.rewind.error.failed', followUp: 'none' }
}

/**
 * agy rewinds with its own `/rewind`: with no snapshot its only mode, `both`,
 * rewinds just the conversation, so it must not promise code.
 */
const agyConversationOnly = (point: RewindPoint, agent: string | undefined) =>
  agent === 'agy' &&
  !point.code &&
  point.modes.length === 1 &&
  point.modes[0] === 'both'

export function rewindModeLabelKey(
  mode: RewindMode,
  point: RewindPoint,
  agent: string | undefined,
): MessageKey {
  if (mode === 'both' && agyConversationOnly(point, agent))
    return 'agents.rewind.mode.agyConversation'
  return `agents.rewind.mode.${mode}`
}

/** A line under the modes, for agy's conversation-only rewind. */
export function rewindModeNoteKey(
  point: RewindPoint,
  agent: string | undefined,
): MessageKey | undefined {
  return agyConversationOnly(point, agent)
    ? 'agents.rewind.mode.agyNote'
    : undefined
}

export function defaultMode(point: RewindPoint): RewindMode | undefined {
  return point.modes.includes('both') ? 'both' : point.modes[0]
}

/**
 * Points depend on the agent's session and on the newest chat item: a new
 * user message adds a point and a rewind or restart changes the session.
 */
export function rewindCacheKey(
  computer: string | undefined,
  pane: string,
  sessionId: string | undefined,
  lastItemId: string | undefined,
) {
  return JSON.stringify([
    computer ?? '',
    pane,
    sessionId ?? '',
    lastItemId ?? '',
  ])
}
