import {
  ArrowUp,
  Check,
  ChevronDown,
  ListPlus,
  Maximize2,
  Zap,
} from 'lucide-react'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import type { AlmaModel, ReasoningEffort, Workspace } from '../relay'
import { haptic } from '../haptics'
import {
  effortLabel,
  groupModelsByProvider,
  reasoningEffortsForModel,
  shortModelName,
  supportsFastMode,
  supportsReasoningEffort,
} from '../screens/modelOptions'
import { BottomSheet } from './BottomSheet'
import { ComposerSendAction } from './ComposerSendAction'
import { useT } from '../i18n'
import type { VoiceInput } from '../speech/VoiceInput'

const ICON = { size: 16, strokeWidth: 2 } as const

/**
 * A draft taller than this (about five lines) offers the full-screen
 * editor. The box itself keeps growing past it, up to its max-height.
 */
export const EXPAND_EDITOR_AFTER = 130

type ComposerProps = {
  value: string
  onChange(
    value: string,
    textarea: HTMLTextAreaElement,
    isComposing: boolean,
  ): void
  onSend(): void
  placeholder: string
  /**
   * The model, its effort and fast mode. Without `models` there is no
   * model chip (a Herdr chat: the agent picks its own model).
   */
  model?: string
  models?: AlmaModel[]
  onModelChange?(model: string): void
  effort?: 'off' | ReasoningEffort
  onEffortChange?(effort: 'off' | ReasoningEffort): void
  fastMode?: boolean
  onFastModeChange?(): void
  attachmentTray?: ReactNode
  /** The tool row's first control: attach, or a surface's own button. */
  attachmentControl?: ReactNode
  projectId?: string
  projects?: Workspace[]
  onProjectChange?(projectId: string): void
  disabled?: boolean
  sending?: boolean
  generating?: boolean
  /**
   * Nothing typed and nothing attached: the mic takes Send's place. By
   * default, an empty text box (a composer with attachments says so).
   */
  empty?: boolean
  /** Send's glyph and name, when it does something else (a terminal's Enter). */
  sendIcon?: ReactNode
  sendLabel?: string
  leading?: ReactNode
  /** Full-screen editor mode: the textarea fills the available height. */
  expanded?: boolean
  /**
   * Opens the full-screen editor; the composer offers it once the draft
   * runs past a few lines (see useComposerEditor).
   */
  onExpand?(): void
  inputBackdrop?: ReactNode
  trailing?: ReactNode
  /** Voice input: the text box's long press, the mic, its hint and view. */
  voice?: Pick<VoiceInput, 'textHold' | 'view' | 'charging'> &
    Partial<Pick<VoiceInput, 'mic' | 'hint'>>
  textareaRef?: React.RefObject<HTMLTextAreaElement>
  onTextareaKeyDown?(event: KeyboardEvent<HTMLTextAreaElement>): boolean | void
  textareaProps?: React.TextareaHTMLAttributes<HTMLTextAreaElement>
  className?: string
}

type Sheet = 'project' | 'model' | null

/**
 * The one composer: the text on top, as tall as the draft (it grows, then
 * scrolls, and offers the full-screen editor), and one tool row below it,
 * attach first and the mic or Send last. A thread, Alma's conversation,
 * a new thread and a Herdr chat all use it.
 */
export function Composer({
  value,
  onChange,
  onSend,
  placeholder,
  model = '',
  models,
  onModelChange,
  effort = 'off',
  onEffortChange,
  fastMode = false,
  onFastModeChange,
  attachmentTray,
  attachmentControl,
  projectId,
  projects = [],
  onProjectChange,
  disabled,
  sending,
  generating,
  empty = !value.trim(),
  sendIcon,
  sendLabel,
  leading,
  expanded = false,
  onExpand,
  inputBackdrop,
  trailing,
  voice,
  textareaRef: providedTextareaRef,
  onTextareaKeyDown,
  textareaProps,
  className,
}: ComposerProps) {
  const t = useT()
  const localTextareaRef = useRef<HTMLTextAreaElement>(null)
  const textareaRef = providedTextareaRef ?? localTextareaRef
  const composing = useRef(false)
  const [sheet, setSheet] = useState<Sheet>(null)
  const selected = models?.find((candidate) => candidate.id === model)
  const groups = useMemo(() => groupModelsByProvider(models ?? []), [models])
  const project = projects.find((candidate) => candidate.id === projectId)
  const efforts = reasoningEffortsForModel(selected)
  const offersEffort = supportsReasoningEffort(selected) && efforts.length > 0
  const offersFastMode = supportsFastMode(selected) && Boolean(onFastModeChange)
  const fastOn = offersFastMode && fastMode
  // Past a few lines the draft offers the full-screen editor. Measured
  // from the box itself, so a draft set from outside (a restored draft, a
  // quote, a reference) counts the same as typing.
  const [overflowing, setOverflowing] = useState(false)
  const measure = useRef(() => {})
  measure.current = () => {
    const textarea = textareaRef.current
    setOverflowing(
      Boolean(textarea) && textarea!.scrollHeight > EXPAND_EDITOR_AFTER,
    )
  }
  useLayoutEffect(() => measure.current(), [value, expanded])
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea || typeof ResizeObserver === 'undefined') return
    // A width change (rotation, a split pane) can rewrap the same draft.
    const observer = new ResizeObserver(() => measure.current())
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [textareaRef])
  const expandable = Boolean(onExpand) && !expanded && overflowing
  const sendButton = (
    <button
      className={`send${generating ? ' queue-send' : ''}`}
      aria-label={
        sendLabel ??
        (generating ? t('composer.queueFollowUp') : t('composer.send'))
      }
      disabled={disabled || sending}
      onMouseDown={(event) => {
        // The default press can blur the editor and move the footer as the
        // keyboard dismisses. Let the native click activate Send first.
        if (
          event.button === 0 &&
          document.activeElement === textareaRef.current
        )
          event.preventDefault()
      }}
      onClick={() => {
        if (composing.current) return
        onSend()
        textareaRef.current?.blur()
      }}
    >
      {sendIcon ?? (
        <span className="send-icons" aria-hidden="true">
          <ArrowUp {...ICON} className="send-icon-send" />
          <ListPlus {...ICON} className="send-icon-queue" />
        </span>
      )}
    </button>
  )
  // The full-screen editor is for typing: no mic there.
  const sendAction = (
    <ComposerSendAction
      mic={expanded ? undefined : voice?.mic}
      empty={empty && !sending}
    >
      {sendButton}
    </ComposerSendAction>
  )
  const modelName = shortModelName(selected)
  const chipEffort =
    offersEffort && effort !== 'off' ? effortLabel(effort) : undefined
  // The chip carries the model, its effort and fast mode at a glance; all
  // three change in the model sheet.
  const modelChip = models ? (
    <button
      className="composer-chip composer-model"
      aria-haspopup="dialog"
      aria-label={
        chipEffort
          ? t(
              fastOn
                ? 'composer.modelChip.withEffortFast'
                : 'composer.modelChip.withEffort',
              { model: modelName, effort: chipEffort },
            )
          : t(
              fastOn
                ? 'composer.modelChip.plainFast'
                : 'composer.modelChip.plain',
              { model: modelName },
            )
      }
      onClick={() => {
        void haptic('selection')
        setSheet('model')
      }}
    >
      {fastOn ? (
        <Zap
          size={13}
          strokeWidth={2}
          className="composer-model-fast"
          aria-hidden="true"
        />
      ) : null}
      <span className="composer-model-name">{modelName}</span>
      {chipEffort ? (
        <span className="composer-model-effort">{chipEffort}</span>
      ) : null}
      <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
    </button>
  ) : null
  return (
    <>
      <div
        className={`composer${expanded ? ' expanded' : ''}${className ? ` ${className}` : ''}`}
      >
        {leading}
        {attachmentTray}
        <div
          className="composer-entry"
          data-expandable={expandable || undefined}
        >
          {/* What a long press on the empty box turns into the hold. */}
          <div
            className="composer-input"
            data-hold-area
            data-charging={voice?.charging || undefined}
          >
            {inputBackdrop}
            <textarea
              {...textareaProps}
              // The full-screen editor is for typing: no long press there.
              {...(expanded ? undefined : voice?.textHold)}
              ref={textareaRef}
              rows={1}
              value={value}
              // The empty box says what a tap and a hold do; the full-screen
              // editor is for typing only.
              placeholder={(!expanded && voice?.hint) || placeholder}
              onChange={(event) =>
                onChange(
                  event.target.value,
                  event.target,
                  (event.nativeEvent as InputEvent).isComposing,
                )
              }
              onCompositionStart={(event) => {
                composing.current = true
                textareaProps?.onCompositionStart?.(event)
              }}
              onCompositionEnd={(event) => {
                composing.current = false
                textareaProps?.onCompositionEnd?.(event)
              }}
              onKeyDown={(event) => {
                if (composing.current) return
                if (onTextareaKeyDown?.(event) === true) return
                if (
                  event.key === 'Enter' &&
                  !event.nativeEvent.isComposing &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault()
                  onSend()
                }
              }}
            />
          </div>
          {expandable ? (
            <button
              type="button"
              className="expand-editor"
              aria-label={t('composer.expandEditor')}
              onClick={onExpand}
            >
              <Maximize2 {...ICON} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {trailing}
        <div className="composer-controls">
          {attachmentControl}
          <div className="composer-options">
            {onProjectChange ? (
              <button
                className="composer-chip"
                aria-haspopup="dialog"
                onClick={() => setSheet('project')}
              >
                <span>{project?.name || t('composer.noProject')}</span>
                <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
            {modelChip}
          </div>
          {sendAction}
        </div>
        {voice?.view}
      </div>
      {sheet === 'project' ? (
        <BottomSheet
          title={t('composer.project')}
          onClose={() => setSheet(null)}
        >
          <div className="sheet-list">
            <OptionRow
              label={t('composer.noProject')}
              selected={!projectId}
              onClick={() => {
                onProjectChange?.('')
                setSheet(null)
              }}
            />
            {projects.map((candidate) => (
              <OptionRow
                key={candidate.id}
                label={candidate.name}
                detail={candidate.path}
                selected={candidate.id === projectId}
                onClick={() => {
                  onProjectChange?.(candidate.id)
                  setSheet(null)
                }}
              />
            ))}
          </div>
        </BottomSheet>
      ) : null}
      {sheet === 'model' ? (
        <BottomSheet
          title={t('composer.model')}
          className="model-sheet"
          onClose={() => setSheet(null)}
        >
          {/* Effort and fast mode first: the model list can be long. */}
          {offersEffort ? (
            <div className="sheet-group">
              <h3>{t('composer.effort.title')}</h3>
              <div className="sheet-list">
                {efforts.map((candidate) => (
                  <OptionRow
                    key={candidate}
                    label={effortLabel(candidate)}
                    selected={candidate === effort}
                    onClick={() => {
                      void haptic('selection')
                      onEffortChange?.(candidate)
                      setSheet(null)
                    }}
                  />
                ))}
              </div>
            </div>
          ) : null}
          {offersFastMode ? (
            <div className="sheet-list">
              <button
                type="button"
                role="switch"
                aria-checked={fastMode}
                className="sheet-row compact composer-fast-row"
                onClick={() => {
                  void haptic('selection')
                  onFastModeChange?.()
                }}
              >
                <span className="sheet-row-copy">
                  <span>{t('composer.fastMode')}</span>
                </span>
                {/* The settings switch's look; the row is the switch. */}
                <span className="settings-switch" aria-hidden="true">
                  <span />
                </span>
              </button>
            </div>
          ) : null}
          {groups.map((group) => (
            <div className="sheet-group" key={group.provider}>
              <h3>{group.provider}</h3>
              <div className="sheet-list">
                {group.models.map((candidate) => (
                  <OptionRow
                    key={candidate.id}
                    label={candidate.name}
                    detail={candidate.modelId}
                    selected={candidate.id === model}
                    onClick={() => {
                      void haptic('selection')
                      onModelChange?.(candidate.id)
                      setSheet(null)
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </BottomSheet>
      ) : null}
    </>
  )
}

export function OptionRow({
  label,
  detail,
  selected,
  onClick,
}: {
  label: string
  detail?: string
  selected: boolean
  onClick(): void
}) {
  return (
    <button
      className={`sheet-row compact${selected ? ' selected' : ''}`}
      aria-current={selected ? 'true' : undefined}
      onClick={onClick}
    >
      <span className="sheet-row-copy">
        <span>{label}</span>
        {detail ? <small>{detail}</small> : null}
      </span>
      {selected ? (
        <Check className="sheet-row-check" size={18} strokeWidth={2} />
      ) : null}
    </button>
  )
}
