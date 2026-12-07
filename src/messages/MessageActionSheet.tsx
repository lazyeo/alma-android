import { LoaderCircle, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { BottomSheet } from '../components/BottomSheet'
import { useT } from '../i18n'

export interface MessageAction {
  id: string
  icon: LucideIcon
  label: string
  onSelect: () => void
  tone?: 'danger'
  /**
   * Actions sharing a group are drawn together; a menu may separate groups.
   * Hosts that do not group leave it out.
   */
  group?: 'respond' | 'text' | 'danger'
  /** The action is running; the row shows a spinner and cannot be pressed again. */
  pending?: boolean
  disabled?: boolean
}

/**
 * The long-press sheet for one message. Hosts decide which actions apply and
 * what they do; this only draws them, so a thread and a Herdr chat share one
 * look and one set of styles.
 */
export function MessageActionSheet({
  actions,
  header,
  title,
  onClose,
}: {
  actions: MessageAction[]
  /** Drawn above the actions, e.g. the quick reactions row. */
  header?: ReactNode
  title?: string
  onClose: () => void
}) {
  const t = useT()
  return (
    <BottomSheet
      title={title ?? t('message.actions.label')}
      className="action-sheet"
      onClose={onClose}
    >
      {header}
      {actions.map(
        ({ id, icon: Icon, label, onSelect, tone, pending, disabled }) => (
          <button
            key={id}
            className={tone === 'danger' ? 'danger-text' : undefined}
            disabled={disabled || pending}
            aria-busy={pending || undefined}
            onClick={onSelect}
          >
            {pending ? (
              <LoaderCircle size={18} className="spinner" aria-hidden="true" />
            ) : (
              <Icon size={18} aria-hidden="true" />
            )}
            {label}
          </button>
        ),
      )}
    </BottomSheet>
  )
}
