import { Search, X } from 'lucide-react'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useRemoteSearch } from '../components/useRemoteSearch'
import { useT } from '../i18n'
import type { AlmaApi } from '../relay'
import { AgentPaneRow } from './AgentsBoard'
import type { AgentWorkspaceModel } from './model'

export function AgentsSearch({
  api,
  desktopId,
  workspaces,
  selectedPaneId,
  compact,
  children,
}: {
  api?: AlmaApi
  desktopId: string
  workspaces: AgentWorkspaceModel[]
  selectedPaneId?: string
  compact?: boolean
  children: ReactNode
}) {
  const t = useT()
  const hintId = useId()
  const [query, setQuery] = useState('')
  const q = query.trim().slice(0, 200).trimEnd()
  const fetchSearch = useCallback(
    async (term: string) => {
      const response = await api?.searchHerdr(term)
      if (!response || response.error?.code === 'search_failed')
        throw new Error('Herdr search failed')
      return response.hits
    },
    [api],
  )
  const local = api !== undefined && api.herdrComputer === undefined
  const { status, hits } = useRemoteSearch(fetchSearch, q, local)
  if (!local) return children

  const panes = q ? workspaces.flatMap((workspace) => workspace.panes) : []
  const paneById = new Map(panes.map((pane) => [pane.id, pane]))
  const results =
    status === 'unsupported'
      ? panes
          .filter((pane) => pane.title.toLowerCase().includes(q.toLowerCase()))
          .map((pane) => ({ pane, snippet: undefined }))
      : hits.flatMap((hit) => {
          const pane = paneById.get(hit.pane)
          return pane ? [{ pane, snippet: hit.snippet }] : []
        })

  return (
    <>
      <div className="agents-search" data-sidebar-swipe-exclude>
        <div className="thread-search-pill">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('agents.search.label')}
            aria-describedby={hintId}
            placeholder={t('agents.search.label')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button
              className="thread-search-clear"
              aria-label={t('threads.search.clear')}
              onClick={() => setQuery('')}
            >
              <X size={16} />
            </button>
          ) : null}
        </div>
        <p id={hintId}>{t('agents.search.scope')}</p>
      </div>
      {q && status !== 'idle' ? (
        <div
          className="agents-search-results search-results"
          aria-live="polite"
        >
          {status === 'loading' ? (
            <p className="empty">{t('threads.search.searching')}</p>
          ) : status === 'error' ? (
            <p className="error">{t('agents.search.failed')}</p>
          ) : results.length ? (
            <div className="agent-pane-list">
              {results.map(({ pane, snippet }) => (
                <AgentPaneRow
                  key={pane.id}
                  desktopId={desktopId}
                  pane={pane}
                  selected={pane.id === selectedPaneId}
                  compact={compact}
                  searchMatch={
                    snippet === undefined ? undefined : { query: q, snippet }
                  }
                />
              ))}
            </div>
          ) : (
            <p className="empty">{t('agents.search.noMatches')}</p>
          )}
          {status === 'unsupported' ? (
            <p className="empty">{t('agents.search.titleOnly')}</p>
          ) : null}
        </div>
      ) : (
        children
      )}
    </>
  )
}
