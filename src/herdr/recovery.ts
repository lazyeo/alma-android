import type { MessageKey } from '../i18n'
import { isUnsupportedEndpoint } from '../relay/almaApi'

export function herdrRecoveryErrorKey(error: unknown): MessageKey {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined
  switch (code) {
    case 'unsupported_agent':
      return 'agents.recovery.unsupportedAgent'
    case 'no_agent_session':
      return 'agents.recovery.noSession'
    case 'not_found':
    case 'pane_not_found':
      return 'agents.recovery.notFound'
    case 'herdr_unavailable':
    case 'computers_unavailable':
      return 'agents.recovery.unavailable'
    case 'busy':
      return 'agents.recovery.busy'
    case 'unsupported':
      return 'agents.recovery.unsupported'
    default:
      if (isUnsupportedEndpoint(error)) return 'agents.recovery.unsupported'
      if (error instanceof Error && error.name === 'AbortError')
        return 'agents.recovery.notConfirmed'
      return 'agents.recovery.failed'
  }
}
