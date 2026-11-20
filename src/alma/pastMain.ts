/**
 * A thread that used to be the personal agent's main conversation, from
 * `GET /api/personal/past` (desktop 0.4.910+). `until` is when it stopped
 * being the main one; `title` may be empty.
 */
export interface PastMainThread {
  threadId: string
  until: string
  title: string
}

export type PastMainResult =
  { status: 'ok'; threads: PastMainThread[] } | { status: 'unsupported' }

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/**
 * Keeps the desktop's order (newest first) and skips entries without a
 * thread id; a missing `until` or `title` becomes an empty string.
 */
export function parsePastMain(value: unknown): PastMainThread[] {
  const threads = record(value).threads
  if (!Array.isArray(threads)) return []
  const seen = new Set<string>()
  const result: PastMainThread[] = []
  for (const raw of threads) {
    const entry = record(raw)
    const threadId = entry.threadId
    if (typeof threadId !== 'string' || !threadId || seen.has(threadId))
      continue
    seen.add(threadId)
    result.push({
      threadId,
      until: typeof entry.until === 'string' ? entry.until : '',
      title: typeof entry.title === 'string' ? entry.title.trim() : '',
    })
  }
  return result
}

/** `until` as a short local date, or undefined when it is not a date. */
export function formatPastMainUntil(until: string, locale?: string) {
  if (!until) return undefined
  const date = new Date(until)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}
