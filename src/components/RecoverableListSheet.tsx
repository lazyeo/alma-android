import { LoaderCircle } from 'lucide-react'
import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useT } from '../i18n'
import { BottomSheet } from './BottomSheet'
import './RecoverableListSheet.css'

export interface RecoverableGroup<T> {
  id: string
  label: string
  items: readonly T[]
}

interface RecoveryRowActions {
  disabled: boolean
  pending: boolean
  recover(): void
  confirmRemove(): void
}

export function RecoverableListSheet<T, R>({
  labels,
  loading,
  loadError,
  groups,
  getKey,
  onClose,
  onRetry,
  onRecover,
  onRecovered,
  onRemove,
  errorMessage,
  renderRow,
}: {
  labels: {
    title: string
    loading: string
    empty: string
    remove: string
    removeTitle: string
    removeDescription: string
  }
  loading?: boolean
  loadError?: string
  groups: readonly RecoverableGroup<T>[]
  getKey(item: T): string
  onClose(): void
  onRetry(): void
  onRecover(item: T): Promise<R>
  onRecovered?(result: R): void
  onRemove(item: T): Promise<void>
  errorMessage(reason: unknown): string
  renderRow(item: T, actions: RecoveryRowActions): ReactNode
}) {
  const t = useT()
  const [confirmation, setConfirmation] = useState<{ item: T }>()
  const [pendingId, setPendingId] = useState<string>()
  const [completedIds, setCompletedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [error, setError] = useState<string>()
  const running = useRef(false)
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const back = useCallback(() => {
    if (running.current) return
    setConfirmation(undefined)
    setError(undefined)
  }, [])

  const mutate = async (item: T, action: 'recover' | 'remove') => {
    if (running.current || !active.current) return
    const id = getKey(item)
    running.current = true
    setPendingId(id)
    setError(undefined)
    try {
      if (action === 'recover') {
        const result = await onRecover(item)
        if (active.current) onRecovered?.(result)
      } else {
        await onRemove(item)
      }
      if (active.current) {
        // The next list response can arrive after the operation finishes.
        setCompletedIds((current) => new Set(current).add(id))
        setConfirmation(undefined)
      }
    } catch (reason) {
      if (active.current) setError(errorMessage(reason))
    } finally {
      running.current = false
      if (active.current) setPendingId(undefined)
    }
  }

  const visible = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !completedIds.has(getKey(item))),
    }))
    .filter((group) => group.items.length > 0)

  return (
    <BottomSheet
      className="recoverable-list-sheet"
      title={confirmation ? labels.removeTitle : labels.title}
      onBack={confirmation ? back : undefined}
      onCloseStart={() => {
        active.current = false
      }}
      onClose={onClose}
      footer={
        confirmation ? (
          <button
            className="danger"
            disabled={pendingId !== undefined}
            onClick={() => void mutate(confirmation.item, 'remove')}
          >
            {pendingId !== undefined ? (
              <LoaderCircle className="spinner" size={16} aria-hidden="true" />
            ) : null}
            {labels.remove}
          </button>
        ) : undefined
      }
    >
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {confirmation ? (
        <p>{labels.removeDescription}</p>
      ) : (
        <>
          {loadError ? (
            <div className="empty">
              <p role="status">{loadError}</p>
              <button className="quiet-text-button" onClick={onRetry}>
                {t('common.tryAgain')}
              </button>
            </div>
          ) : loading ? (
            <p className="empty" role="status">
              {labels.loading}
            </p>
          ) : visible.length === 0 ? (
            <p className="empty">{labels.empty}</p>
          ) : null}
          {visible.map((group) => (
            <section
              className="recoverable-list-group"
              key={group.id}
              aria-label={group.label}
              role="group"
            >
              <h3>{group.label}</h3>
              <div className="recoverable-list-rows">
                {group.items.map((item) => {
                  const id = getKey(item)
                  return (
                    <Fragment key={id}>
                      {renderRow(item, {
                        disabled: pendingId !== undefined,
                        pending: pendingId === id,
                        recover: () => void mutate(item, 'recover'),
                        confirmRemove: () => {
                          if (running.current || !active.current) return
                          setError(undefined)
                          setConfirmation({ item })
                        },
                      })}
                    </Fragment>
                  )
                })}
              </div>
            </section>
          ))}
        </>
      )}
    </BottomSheet>
  )
}
