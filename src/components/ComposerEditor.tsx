import { Minimize2 } from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { useT } from '../i18n'
import { shouldFinishOverlayClose } from '../overlayClosing'
import { useAnimatedOverlay } from './useAnimatedOverlay'

export type ComposerEditor = ReturnType<typeof useComposerEditor>

/**
 * The composer's full-screen editor. One composer instance moves between
 * the footer and the editor, so the draft, references, attachments and
 * actions stay shared; the editor grows out of the footer's shell.
 */
export function useComposerEditor({
  shellRef,
  textareaRef,
}: {
  /** The inline composer's shell: the editor morphs from its box. */
  shellRef: RefObject<HTMLElement>
  textareaRef: RefObject<HTMLTextAreaElement>
}) {
  const [open, setOpen] = useState(false)
  const overlay = useAnimatedOverlay(open, () => setOpen(false))
  const [origin, setOrigin] = useState<DOMRect>()
  useEffect(() => {
    if (!open) return
    const area = textareaRef.current
    area?.focus()
    area?.setSelectionRange(area.value.length, area.value.length)
  }, [open, textareaRef])
  const wasRendered = useRef(false)
  useEffect(() => {
    const rendered = wasRendered.current
    wasRendered.current = overlay.rendered
    // Only after a collapse finishes, never on mount (would pop the keyboard).
    if (open || overlay.rendered || !rendered) return
    const area = textareaRef.current
    area?.focus()
    area?.setSelectionRange(area.value.length, area.value.length)
  }, [open, overlay.rendered, textareaRef])
  return {
    open,
    overlay,
    origin,
    expand() {
      const box = shellRef.current?.getBoundingClientRect()
      if (box) setOrigin(box)
      setOpen(true)
    },
  }
}

/** Hosts the composer full screen while the editor is open. */
export function ComposerEditorOverlay({
  editor,
  children,
}: {
  editor: ComposerEditor
  children: ReactNode
}) {
  const t = useT()
  const { overlay, origin } = editor
  if (!overlay.rendered) return null
  const style = origin
    ? ({
        '--editor-origin-left': `${origin.left}px`,
        '--editor-origin-top': `${origin.top}px`,
        '--editor-origin-scale-x': `${origin.width / window.innerWidth}`,
        '--editor-origin-scale-y': `${origin.height / window.innerHeight}`,
      } as CSSProperties)
    : undefined
  return (
    <div
      className={`fullscreen-editor${overlay.closing ? ' closing' : ''}`}
      style={style}
      onAnimationEnd={(event) => {
        if (
          (event.animationName === 'fullscreen-editor-out' ||
            event.animationName === 'fullscreen-editor-reduced-out') &&
          shouldFinishOverlayClose(
            overlay.closing,
            event.target,
            event.currentTarget,
          )
        )
          overlay.finishClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('thread.editor.label')}
    >
      <header>
        <button
          className="editor-minimize"
          onClick={overlay.requestClose}
          aria-label={t('thread.editor.minimize')}
        >
          <Minimize2 size={16} strokeWidth={2} />
        </button>
      </header>
      {children}
    </div>
  )
}
