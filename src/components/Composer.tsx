import { ArrowUp, Check, ChevronDown, ListPlus } from 'lucide-react'
import {
  useEffect,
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
import { nextFoldedMultiline } from './composerMultiline'
import { useT } from '../i18n'
import type { VoiceInput } from '../speech/VoiceInput'

const ICON = { size: 16, strokeWidth: 2 } as const

let measureContext: CanvasRenderingContext2D | null | undefined
/** The draft's width on one line in the text box's font, if measurable. */
function textWidth(text: string, font: string) {
  if (measureContext === undefined) {
    try {
      measureContext = document.createElement('canvas').getContext('2d')
    } catch {
      measureContext = null
    }
  }
  if (!measureContext) return undefined
  measureContext.font = font
  return measureContext.measureText(text).width
}

type ComposerProps = {
  value: string
  onChange(
    value: string,
    textarea: HTMLTextAreaElement,
    isComposing: boolean,
  ): void
  onSend(): void
  placeholder: string
  model: string
  models: AlmaModel[]
  onModelChange(model: string): void
  effort: 'off' | ReasoningEffort
  onEffortChange(effort: 'off' | ReasoningEffort): void
  fastMode?: boolean
  onFastModeChange?(): void
  attachmentTray?: ReactNode
  attachmentControl: ReactNode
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
  leading?: ReactNode
  /** Full-screen editor mode: the textarea fills the available height. */
  expanded?: boolean
  inputBackdrop?: ReactNode
  trailing?: ReactNode
  /**
   * Folds into one row around the text box: attach, the box, the model and
   * Send (a thread's composer). Off, the controls sit below the text with
   * the project (a new thread).
   */
  collapsible?: boolean
  /** Voice input: the text box's long press, the mic, its hint and view. */
  voice?: Pick<VoiceInput, 'textHold' | 'mic' | 'hint' | 'view' | 'charging'>
  textareaRef?: React.RefObject<HTMLTextAreaElement>
  onTextareaKeyDown?(event: KeyboardEvent<HTMLTextAreaElement>): boolean | void
  textareaProps?: React.TextareaHTMLAttributes<HTMLTextAreaElement>
}

type Sheet = 'project' | 'model' | null

export function Composer({
  value,
  onChange,
  onSend,
  placeholder,
  model,
  models,
  onModelChange,
  effort,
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
  leading,
  expanded = false,
  inputBackdrop,
  trailing,
  collapsible = false,
  voice,
  textareaRef: providedTextareaRef,
  onTextareaKeyDown,
  textareaProps,
}: ComposerProps) {
  const t = useT()
  const localTextareaRef = useRef<HTMLTextAreaElement>(null)
  const textareaRef = providedTextareaRef ?? localTextareaRef
  const composing = useRef(false)
  const [sheet, setSheet] = useState<Sheet>(null)
  const selected = models.find((candidate) => candidate.id === model)
  const groups = useMemo(() => groupModelsByProvider(models), [models])
  const project = projects.find((candidate) => candidate.id === projectId)
  const efforts = reasoningEffortsForModel(selected)
  const offersFastMode = supportsFastMode(selected) && Boolean(onFastModeChange)
  // A collapsible composer rests as one row: attach, the text box, the
  // model and Send, so a photo or a model switch is one tap away.
  const folds = collapsible && !expanded
  const [multiline, setMultiline] = useState(false)
  const multilineRef = useRef(false)
  // The text width the one-row capsule offers, kept from the last one-row
  // measure: the wrapped layout is wider and cannot tell it.
  const oneRowWidth = useRef<number>()
  const measureMultiline = useRef<() => void>(() => {})
  measureMultiline.current = () => {
    const textarea = textareaRef.current
    if (!folds || !textarea) return
    const style = getComputedStyle(textarea)
    const oneLineHeight = Math.max(
      parseFloat(style.minHeight),
      parseFloat(style.lineHeight) +
        parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom),
    )
    if (!multilineRef.current)
      oneRowWidth.current =
        textarea.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
    const next = nextFoldedMultiline({
      multiline: multilineRef.current,
      draft: textarea.value,
      wraps: textarea.clientHeight > oneLineHeight + 1,
      fitsOneRow: () => {
        const width = textWidth(textarea.value, style.font)
        if (width === undefined || oneRowWidth.current === undefined)
          return undefined
        return width <= oneRowWidth.current
      },
    })
    multilineRef.current = next
    setMultiline(next)
  }
  useEffect(() => {
    const textarea = textareaRef.current
    if (!folds || !textarea || typeof ResizeObserver === 'undefined') return
    // Observe the autosized textarea: a width change can wrap the same draft
    // without an input event or any change to the toolbar state.
    const observer = new ResizeObserver(() => measureMultiline.current())
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [folds, textareaRef])
  // Deleting text in the wrapped layout may not resize the wide box, so the
  // draft itself is checked too.
  useEffect(() => {
    if (typeof ResizeObserver !== 'undefined') measureMultiline.current()
  }, [value])
  const sendButton = (
    <button
      className={`send${generating ? ' queue-send' : ''}`}
      aria-label={generating ? t('composer.queueFollowUp') : t('composer.send')}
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
      <span className="send-icons" aria-hidden="true">
        <ArrowUp {...ICON} className="send-icon-send" />
        <ListPlus {...ICON} className="send-icon-queue" />
      </span>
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
  // The chip shows the model; its name says the effort too, which lives
  // in the model sheet with fast mode.
  const modelChip = (
    <button
      className="composer-chip composer-model"
      aria-haspopup="dialog"
      aria-label={
        supportsReasoningEffort(selected)
          ? t('composer.modelChip.withEffort', {
              model: shortModelName(selected),
              effort: effortLabel(effort),
            })
          : t('composer.modelChip.plain', { model: shortModelName(selected) })
      }
      onClick={() => {
        void haptic('selection')
        setSheet('model')
      }}
    >
      <span>{shortModelName(selected)}</span>
      <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
    </button>
  )
  // Folded, everything rides in the entry row; otherwise the controls sit
  // below the text, with the project a new thread starts in.
  const controls = folds ? null : (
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
      <span className="composer-spacer" />
      {sendAction}
    </div>
  )
  return (
    <>
      <div
        className={`composer${expanded ? ' expanded' : ''}`}
        data-folded={folds || undefined}
        data-multiline={folds && multiline ? true : undefined}
      >
        {leading}
        {attachmentTray}
        <div className="composer-entry">
          {folds ? attachmentControl : null}
          {/* The capsule: what a long press turns into the hold. */}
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
          {folds ? modelChip : null}
          {folds ? sendAction : null}
        </div>
        {trailing}
        {controls}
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
          {efforts.length ? (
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
                      onEffortChange(candidate)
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
                      onModelChange(candidate.id)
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
