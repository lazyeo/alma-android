import {
  AtSign,
  Copy,
  GitBranch,
  PencilLine,
  Quote,
  RotateCcw,
  Share2,
  TextSelection,
  Trash2,
} from 'lucide-react'
import { haptic } from '../haptics'
import type { MessageKey } from '../i18n'
import type { MessageAction } from '../messages/MessageActionSheet'
import type { MessageRetry } from '../messages/messageRetry'

type Translate = (key: MessageKey) => string

function withHaptic(action: () => void) {
  return () => {
    void haptic('light')
    action()
  }
}

/**
 * Share as a standalone entry, so a host that builds its own list (a Herdr
 * chat offers no branch or delete) still gets the same item a thread does.
 */
export function messageShareAction(
  t: Translate,
  onShare: () => void,
): MessageAction {
  return {
    id: 'share',
    icon: Share2,
    label: t('message.actions.share'),
    group: 'text',
    onSelect: withHaptic(onShare),
  }
}

/**
 * The actions a thread's long-press menu offers for one message, in order.
 * Kept out of ThreadScreen so the order and the visibility rules can be
 * tested without mounting the whole screen.
 *
 * Order follows the desktop app: answering the message (quote, mention, edit,
 * retry, branch), then working with its text (copy, select, share), then
 * delete on its own. Branch, share and delete depend on what the desktop and
 * the row support, so the caller decides through the can* flags.
 */
export function threadMessageActions({
  t,
  hasText,
  isUser,
  retry,
  canBranch,
  branchPending,
  canShare,
  canDelete,
  onCopy,
  onSelectText,
  onQuote,
  onMention,
  onEditResend,
  onRetry,
  onBranch,
  onShare,
  onDelete,
}: {
  t: Translate
  hasText: boolean
  isUser: boolean
  retry: MessageRetry | undefined
  onCopy: () => void
  onSelectText: () => void
  onQuote: () => void
  onMention: () => void
  onEditResend: () => void
  onRetry: () => void
  // Optional so hosts that predate these actions stay unchanged; an action is
  // offered only when its flag is true and its handler is given.
  canBranch?: boolean
  /** A branch of this thread is on its way; the row shows a spinner. */
  branchPending?: boolean
  canShare?: boolean
  canDelete?: boolean
  onBranch?: () => void
  onShare?: () => void
  onDelete?: () => void
}): MessageAction[] {
  const actions: MessageAction[] = []
  if (hasText)
    actions.push({
      id: 'quote',
      icon: Quote,
      label: t('message.actions.quote'),
      group: 'respond',
      onSelect: withHaptic(onQuote),
    })
  actions.push({
    id: 'mention',
    icon: AtSign,
    label: t('message.actions.mention'),
    group: 'respond',
    onSelect: withHaptic(onMention),
  })
  if (isUser)
    actions.push({
      id: 'editResend',
      icon: PencilLine,
      label: t('message.actions.editResend'),
      group: 'respond',
      onSelect: withHaptic(onEditResend),
    })
  if (retry)
    actions.push({
      id: 'retry',
      icon: RotateCcw,
      label: t(
        retry.kind === 'resend'
          ? 'message.actions.resend'
          : 'message.actions.retry',
      ),
      group: 'respond',
      onSelect: withHaptic(onRetry),
    })
  if (canBranch && onBranch)
    actions.push({
      id: 'branch',
      icon: GitBranch,
      label: t('message.actions.branch'),
      group: 'respond',
      pending: branchPending,
      onSelect: withHaptic(onBranch),
    })
  actions.push(
    {
      id: 'copy',
      icon: Copy,
      label: t('message.actions.copy'),
      group: 'text',
      onSelect: withHaptic(onCopy),
    },
    // Select text never fired a haptic in the inline sheet; kept that way.
    {
      id: 'select',
      icon: TextSelection,
      label: t('message.actions.select'),
      group: 'text',
      onSelect: onSelectText,
    },
  )
  if (canShare && onShare) actions.push(messageShareAction(t, onShare))
  if (canDelete && onDelete)
    actions.push({
      id: 'delete',
      icon: Trash2,
      label: t('message.actions.delete'),
      tone: 'danger',
      group: 'danger',
      onSelect: withHaptic(onDelete),
    })
  return actions
}
