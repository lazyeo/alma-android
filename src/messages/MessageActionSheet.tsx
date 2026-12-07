import { LoaderCircle, type LucideIcon } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import {
  AnchoredMenu,
  pointAnchor,
  type AnchoredMenuItem,
} from '../components/AnchoredMenu'
import { BottomSheet } from '../components/BottomSheet'
import { useT } from '../i18n'
import { useLayoutMode } from '../layout/useLayoutMode'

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

/** Where the message was pressed, in viewport pixels. */
export interface MessageActionPoint {
  x: number
  y: number
}

/**
 * Menu rows for the actions: a divider under the header, between groups,
 * and before the first danger action, which reads like any destructive
 * menu row.
 */
function messageMenuItems(
  actions: MessageAction[],
  hasHeader: boolean,
): AnchoredMenuItem[] {
  return actions.flatMap((action, index): AnchoredMenuItem[] => {
    const previous = actions[index - 1]
    const danger = action.tone === 'danger'
    const divided = previous
      ? (danger && previous.tone !== 'danger') ||
        Boolean(
          action.group && previous.group && action.group !== previous.group,
        )
      : hasHeader
    const { id, icon: Icon, label, onSelect, pending, disabled } = action
    const row: AnchoredMenuItem = {
      key: id,
      label,
      icon: <Icon size={16} aria-hidden="true" />,
      destructive: danger,
      pending,
      disabled,
      onSelect,
    }
    return divided ? [{ type: 'separator', key: `before-${id}` }, row] : [row]
  })
}

/**
 * The long-press actions for one message. Hosts decide which actions apply
 * and what they do; this only draws them, so a thread and a Herdr chat
 * share one look and one set of styles. On a phone they are a bottom sheet;
 * in the split layout, given the press point, a compact menu beside the
 * lifted message, so it never spans both panes.
 */
export function MessageActionSheet({
  actions,
  header,
  title,
  anchorPoint,
  onClose,
}: {
  actions: MessageAction[]
  /** Drawn above the actions, e.g. the quick reactions row. */
  header?: ReactNode
  title?: string
  /** The long-press (or button) point; without it the sheet is used. */
  anchorPoint?: MessageActionPoint
  onClose: () => void
}) {
  const t = useT()
  const layout = useLayoutMode()
  const label = title ?? t('message.actions.label')
  // Stable across host re-renders (Rewind points loading), which would
  // otherwise place the menu again and pull focus back to it.
  const x = anchorPoint?.x
  const y = anchorPoint?.y
  const anchorRect = useMemo(
    () => (x === undefined || y === undefined ? undefined : pointAnchor(x, y)),
    [x, y],
  )
  if (layout === 'split' && anchorRect)
    return (
      <AnchoredMenu
        // Mounted only while open: the host drops it to close it, and a
        // pick or Escape closes it here through its exit, then onClose.
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
        anchorRect={anchorRect}
        label={label}
        header={header}
        className="message-action-menu"
        // The message is in the thread pane; the menu stays there too.
        boundsSelector=".split-main"
        items={messageMenuItems(actions, Boolean(header))}
      />
    )
  return (
    <BottomSheet title={label} className="action-sheet" onClose={onClose}>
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
