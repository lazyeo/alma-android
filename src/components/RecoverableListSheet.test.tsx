// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RecoverableListSheet } from './RecoverableListSheet'

afterEach(cleanup)

const messages = {
  title: 'Archived',
  loading: 'Loading…',
  empty: 'Nothing to recover',
  remove: 'Remove forever',
  removeTitle: 'Remove this item?',
  removeDescription: 'This cannot be undone.',
}

const groups = [
  { id: 'a', label: 'First workspace', items: [{ id: '1', name: 'One' }] },
  { id: 'b', label: 'Second workspace', items: [{ id: '2', name: 'Two' }] },
]

function setup({
  state = 'ready',
  recover = vi.fn(async () => 'opened'),
  remove = vi.fn(async () => {}),
  onRecovered = vi.fn(),
}: {
  state?: 'loading' | 'error' | 'ready'
  recover?: (item: (typeof groups)[number]['items'][number]) => Promise<unknown>
  remove?: (item: (typeof groups)[number]['items'][number]) => Promise<void>
  onRecovered?: (result: unknown) => void
} = {}) {
  const onRetry = vi.fn()
  const view = render(
    <RecoverableListSheet
      labels={messages}
      loading={state === 'loading'}
      loadError={state === 'error' ? 'Could not load' : undefined}
      getKey={(row) => row.id}
      groups={groups}
      onClose={vi.fn()}
      onRetry={onRetry}
      onRecover={recover}
      onRecovered={onRecovered}
      onRemove={remove}
      errorMessage={() => 'Operation failed'}
      renderRow={(item, actions) => (
        <>
          <button disabled={actions.disabled} onClick={actions.recover}>
            {item.name}
          </button>
          <button disabled={actions.disabled} onClick={actions.confirmRemove}>
            Remove {item.name}
          </button>
        </>
      )}
    />,
  )
  return { ...view, onRetry, recover, remove }
}

it('renders keyed workspace groups and requires confirmation before permanent removal', async () => {
  const { remove } = setup()
  const group = screen.getByRole('group', { name: 'Second workspace' })
  fireEvent.click(within(group).getByRole('button', { name: 'Remove Two' }))
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Remove forever' }))
  expect(remove).toHaveBeenCalledWith({ id: '2', name: 'Two' })
  await screen.findByRole('group', { name: 'First workspace' })
  expect(screen.queryByRole('group', { name: 'Second workspace' })).toBeNull()
})

it('blocks duplicate recoveries and exposes a localized failure without losing the row', async () => {
  let reject!: (reason: Error) => void
  const recover = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail
      }),
  )
  setup({ recover })
  const row = screen.getByRole('button', { name: 'One' })
  fireEvent.click(row)
  fireEvent.click(row)
  expect(recover).toHaveBeenCalledTimes(1)
  reject(new Error('private server details'))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Operation failed',
  )
  expect(screen.getByRole('button', { name: 'One' })).toBeTruthy()
})

it('offers retry after a load failure', () => {
  const { onRetry } = setup({ state: 'error' })
  expect(screen.getByText('Could not load')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(onRetry).toHaveBeenCalledOnce()
})

it('does not send a late recovery result to a dismissed sheet', async () => {
  let resolve!: (value: string) => void
  const recover = () =>
    new Promise<string>((complete) => {
      resolve = complete
    })
  const onRecovered = vi.fn()
  const { unmount } = setup({ recover, onRecovered })
  fireEvent.click(screen.getByRole('button', { name: 'One' }))
  unmount()
  await act(async () => resolve('other-pane'))
  expect(onRecovered).not.toHaveBeenCalled()
})
