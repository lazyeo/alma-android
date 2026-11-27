import { useEffect, useState } from 'react'
import { isUnsupportedEndpoint } from '../relay'

type SearchFetcher<Hit> = (query: string) => Promise<Hit[]>
type SearchResult<Hit> =
  | { status: 'idle' | 'loading' | 'unsupported' | 'error'; hits: [] }
  | { status: 'success'; hits: Hit[] }

export function useRemoteSearch<Hit>(
  fetcher: SearchFetcher<Hit> | undefined,
  query: string,
  enabled = true,
): SearchResult<Hit> {
  const q = query.trim()
  const [unsupported, setUnsupported] = useState<SearchFetcher<Hit>>()
  const [response, setResponse] = useState<{
    fetcher: SearchFetcher<Hit>
    query: string
    result: SearchResult<Hit>
  }>()

  useEffect(() => {
    setResponse(undefined)
    if (!enabled || !fetcher || q.length < 2 || fetcher === unsupported) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const hits = await fetcher(q)
        if (!cancelled)
          setResponse({
            fetcher,
            query: q,
            result: { status: 'success', hits },
          })
      } catch (error) {
        if (cancelled) return
        if (isUnsupportedEndpoint(error)) setUnsupported(() => fetcher)
        else
          setResponse({
            fetcher,
            query: q,
            result: { status: 'error', hits: [] },
          })
      }
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [enabled, fetcher, q, unsupported])

  if (!enabled || !fetcher) return { status: 'idle', hits: [] }
  if (fetcher === unsupported) return { status: 'unsupported', hits: [] }
  if (q.length < 2) return { status: 'idle', hits: [] }
  return response?.fetcher === fetcher && response.query === q
    ? response.result
    : { status: 'loading', hits: [] }
}
