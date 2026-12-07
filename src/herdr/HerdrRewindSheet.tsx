import { FileText, LoaderCircle, Square } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BottomSheet } from '../components/BottomSheet'
import { haptic } from '../haptics'
import { useLanguage } from '../i18n'
import {
  defaultMode,
  rewindErrorKey,
  rewindModeLabelKey,
  rewindModeNoteKey,
  type RewindFailure,
  type RewindMode,
  type RewindPoint,
  type RewindPreview,
  type RewindResult,
} from './rewind'
import './HerdrRewindSheet.css'

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; preview: RewindPreview }
  | { status: 'failed' }

const touchesCode = (mode: RewindMode | undefined) =>
  mode === 'both' || mode === 'code'

/**
 * Confirms a rewind to before one user message. The sheet is the
 * confirmation itself, so its danger footer button sends the request.
 *
 * The host injects the network calls so the sheet stays testable without an
 * AlmaApi, and it receives every outcome through `onDone`/`onFailure` even
 * after the sheet was closed mid-request: a rewind keeps running on the
 * desktop, so the host owns the draft, reloads and its own per-pane lock.
 */
export function HerdrRewindSheet({
  point,
  agent,
  working,
  loadPreview,
  rewind,
  onStop,
  onClose,
  onDone,
  onFailure,
}: {
  point: RewindPoint
  agent?: string
  /** The pane's agent is working; the desktop refuses with `agent_busy`. */
  working: boolean
  loadPreview(messageId: string): Promise<RewindPreview>
  rewind(mode: RewindMode): Promise<RewindResult>
  onStop(): void
  onClose(): void
  onDone(result: RewindResult): void
  onFailure?(failure: RewindFailure): void
}) {
  const { t, locale } = useLanguage()
  const [mode, setMode] = useState(() => defaultMode(point))
  const [preview, setPreview] = useState<PreviewState>()
  const [running, setRunning] = useState(false)
  const [failure, setFailure] = useState<RewindFailure>()
  // State updates land a render late; a ref stops a double tap from sending
  // two rewinds before the button disables.
  const lock = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    // StrictMode unmounts and remounts once in dev; set it back on remount.
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Without a snapshot before this point the answer is known to be `null`,
  // so only ask the desktop when one exists. One answer serves both code
  // modes, so it is fetched at most once per sheet.
  const needsPreview = touchesCode(mode) && point.code
  const previewStarted = preview !== undefined
  useEffect(() => {
    if (!needsPreview || previewStarted) return
    setPreview({ status: 'loading' })
    loadPreview(point.id).then(
      (value) => {
        if (mounted.current) setPreview({ status: 'ready', preview: value })
      },
      () => {
        if (mounted.current) setPreview({ status: 'failed' })
      },
    )
  }, [loadPreview, needsPreview, point.id, previewStarted])

  const time = useMemo(() => {
    const date = new Date(point.time)
    return Number.isNaN(date.getTime())
      ? ''
      : new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date)
  }, [locale, point.time])

  const confirm = async () => {
    if (!mode || working || settled || lock.current) return
    lock.current = true
    void haptic('light')
    setRunning(true)
    setFailure(undefined)
    try {
      const result = await rewind(mode)
      onDone(result)
    } catch (error) {
      const mapped = rewindErrorKey(error)
      if (mounted.current) setFailure(mapped)
      onFailure?.(mapped)
    } finally {
      lock.current = false
      if (mounted.current) setRunning(false)
    }
  }

  const note = rewindModeNoteKey(point, agent)
  // After these the same request can't help: the entry is gone, the message
  // is gone, or the desktop may already have rewound. Only the user's own
  // look at the reloaded chat should lead to another try.
  const settled =
    failure?.followUp === 'hide' ||
    failure?.followUp === 'reload' ||
    failure?.followUp === 'verify'
  const showStop = working || failure?.followUp === 'stop'
  const codePreview =
    !touchesCode(mode) || note ? null : !point.code ? (
      <p className="sheet-note">{t('agents.rewind.sheet.previewNone')}</p>
    ) : !preview || preview.status === 'loading' ? (
      <p className="sheet-status">{t('agents.rewind.sheet.previewLoading')}</p>
    ) : preview.status === 'failed' ? (
      <p className="sheet-note">{t('agents.rewind.sheet.previewFailed')}</p>
    ) : preview.preview === null ? (
      <p className="sheet-note">{t('agents.rewind.sheet.previewNone')}</p>
    ) : (
      <ChangesPreview changes={preview.preview} />
    )

  return (
    <BottomSheet
      title={t('agents.rewind.sheet.title')}
      className="herdr-rewind-sheet"
      onClose={onClose}
      footer={
        <button
          className="danger"
          disabled={!mode || working || running || settled}
          aria-busy={running || undefined}
          onClick={() => void confirm()}
        >
          {running ? (
            <LoaderCircle className="spinner" size={16} aria-hidden="true" />
          ) : null}
          {running
            ? t('agents.rewind.sheet.running')
            : t('agents.rewind.sheet.confirm')}
        </button>
      }
    >
      <blockquote className="herdr-rewind-excerpt">
        {point.text ? <p>{point.text}</p> : null}
        {time ? <time dateTime={point.time}>{time}</time> : null}
      </blockquote>
      <div
        className="herdr-rewind-modes"
        role="group"
        aria-label={t('agents.rewind.sheet.modes')}
      >
        {point.modes.map((option) => (
          <button
            key={option}
            className="chip-button"
            aria-pressed={option === mode}
            disabled={running}
            onClick={() => {
              if (option === mode) return
              void haptic('selection')
              setMode(option)
            }}
          >
            {t(rewindModeLabelKey(option, point, agent))}
          </button>
        ))}
      </div>
      {note ? <p className="sheet-note">{t(note)}</p> : null}
      {codePreview}
      <p className="sheet-note">
        {mode === 'code'
          ? t('agents.rewind.sheet.explainCode')
          : t('agents.rewind.sheet.explainConversation')}
      </p>
      {failure ? (
        <div className="sheet-error" role="alert">
          <p>{t(failure.key)}</p>
          {failure.detail ? (
            <p className="herdr-rewind-detail">{failure.detail}</p>
          ) : null}
        </div>
      ) : working ? (
        <p className="sheet-status">{t('agents.rewind.error.agentBusy')}</p>
      ) : null}
      {showStop ? (
        <button
          className="sheet-secondary-action"
          disabled={running}
          onClick={() => {
            void haptic('light')
            onStop()
          }}
        >
          <Square size={16} aria-hidden="true" />
          {t('agents.stop')}
        </button>
      ) : null}
    </BottomSheet>
  )
}

function ChangesPreview({
  changes,
}: {
  changes: Exclude<RewindPreview, null>
}) {
  const { t } = useLanguage()
  const more = changes.files - changes.paths.length
  return (
    <section className="herdr-rewind-changes">
      <p className="herdr-rewind-summary">
        <span>
          {t('agents.rewind.sheet.previewFiles', { count: changes.files })}
        </span>
        <span
          className="thread-files-row-stats"
          aria-label={t('agents.rewind.sheet.previewStats', {
            insertions: changes.insertions,
            deletions: changes.deletions,
          })}
        >
          <span aria-hidden="true">+{changes.insertions}</span>
          <span aria-hidden="true">−{changes.deletions}</span>
        </span>
      </p>
      {changes.paths.length ? (
        <ul className="herdr-rewind-paths">
          {changes.paths.map((path) => (
            // The changed-file row look from the thread's Files sheet; these
            // rows are not buttons because the desktop sends no per-file diff.
            <li className="thread-files-row" key={path} title={path}>
              <FileText size={16} aria-hidden="true" />
              <span className="thread-files-row-copy">
                <strong>{path.split(/[\\/]/).pop() || path}</strong>
                <small>{path}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {more > 0 ? (
        <p className="sheet-status">
          {t('agents.rewind.sheet.previewMore', { count: more })}
        </p>
      ) : null}
    </section>
  )
}
