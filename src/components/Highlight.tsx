export function highlightQuery(text: string, query: string) {
  const needle = query.trim()
  if (!needle) return [{ text, match: false }]
  const literal = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts: Array<{ text: string; match: boolean }> = []
  let start = 0
  for (const match of text.matchAll(new RegExp(literal, 'giu'))) {
    const index = match.index
    if (index > start)
      parts.push({ text: text.slice(start, index), match: false })
    parts.push({ text: match[0], match: true })
    start = index + match[0].length
  }
  if (start < text.length) parts.push({ text: text.slice(start), match: false })
  return parts
}

export function Highlight({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightQuery(text, query).map((part, index) =>
        part.match ? (
          <mark key={index}>{part.text}</mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  )
}
