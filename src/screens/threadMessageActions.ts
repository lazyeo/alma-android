import {
  AtSign,
  Copy,
  PencilLine,
  Quote,
  RotateCcw,
  TextSelection,
} from 'lucide-react'
import { haptic } from '../haptics'
import type { MessageKey } from '../i18n'
import type { MessageAction } from '../messages/MessageActionSheet'
import type { MessageRetry } from '../messages/messageRetry'

/**
 * The actions a thread's long-press sheet offers for one message, in order.
 * Kept out of ThreadScreen so the order and the visibility rules can be
 * tested without mounting the whole screen.
 */
export function threadMessageActions({
  t,
  hasText,
  isUser,
  retry,
  onCopy,
  onSelectText,
  onQuote,
  onMention,
  onEditResend,
  onRetry,
}: {
  t: (key: MessageKey) => string
  hasText: boolean
  isUser: boolean
  retry: MessageRetry | undefined
  onCopy: () => void
  onSelectText: () => void
  onQuote: () => void
  onMention: () => void
  onEditResend: () => void
  onRetry: () => void
}): MessageAction[] {
  const withHaptic = (action: () => void) => () => {
    void haptic('light')
    action()
  }
  const actions: MessageAction[] = [
    {
      id: 'copy',
      icon: Copy,
      label: t('message.actions.copy'),
      onSelect: withHaptic(onCopy),
    },
    // Select text never fired a haptic in the inline sheet; kept that way.
    {
      id: 'select',
      icon: TextSelection,
      label: t('message.actions.select'),
      onSelect: onSelectText,
    },
  ]
  if (hasText)
    actions.push({
      id: 'quote',
      icon: Quote,
      label: t('message.actions.quote'),
      onSelect: withHaptic(onQuote),
    })
  actions.push({
    id: 'mention',
    icon: AtSign,
    label: t('message.actions.mention'),
    onSelect: withHaptic(onMention),
  })
  if (isUser)
    actions.push({
      id: 'editResend',
      icon: PencilLine,
      label: t('message.actions.editResend'),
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
      onSelect: withHaptic(onRetry),
    })
  return actions
}
