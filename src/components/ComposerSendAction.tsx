import { Mic } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '../i18n'
import type { VoiceInput } from '../speech/VoiceInput'

/**
 * A composer's last control: the mic while there is nothing to send, Send
 * (`children`) once there is. A tap on the mic dictates, a hold talks (see
 * VoiceInput's `mic`). Without voice input (the web build) it is always
 * Send. Shared by the Alma composer and Herdr's.
 */
export function ComposerSendAction({
  mic,
  empty,
  className = 'composer-mic',
  children,
}: {
  /** The voice input's mic props; absent, there is no mic. */
  mic?: VoiceInput['mic']
  /** Nothing typed and nothing attached. */
  empty: boolean
  className?: string
  /** The composer's Send button. */
  children: ReactNode
}) {
  const t = useT()
  if (!mic || !empty) return <>{children}</>
  return (
    <button
      type="button"
      className={className}
      aria-label={t('composer.dictate')}
      {...mic}
    >
      <Mic size={16} strokeWidth={2} aria-hidden="true" />
    </button>
  )
}
