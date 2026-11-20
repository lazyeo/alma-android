/**
 * The desktop composer inserts a picked skill as the literal text `<name>`,
 * delimited by whitespace, and renders a chip for it when the name is one of
 * its skills. Anything else in angle brackets (`<sha>`, `<b>`) is plain text.
 */
export type SkillTagSegment =
  { type: 'text'; text: string } | { type: 'skill'; name: string }

// Same boundaries as the desktop composer: start or whitespace before the tag,
// whitespace or end after it. The name itself has no whitespace or brackets.
const SKILL_TAG_RE = /(^|\s)<([^\s<>]+)>(?=\s|$)/g
const CANDIDATE_RE = /(?:^|\s)<[^\s<>]+>(?=\s|$)/

/** True when `text` contains something that could be a skill tag. */
export function hasSkillTagCandidate(text: string): boolean {
  return CANDIDATE_RE.test(text)
}

/** Splits `text` into plain runs and the skill tags whose name is known. */
export function splitSkillTags(
  text: string,
  names: ReadonlySet<string>,
): SkillTagSegment[] {
  const segments: SkillTagSegment[] = []
  let cursor = 0
  if (names.size)
    for (const match of text.matchAll(SKILL_TAG_RE)) {
      const name = match[2]
      if (!names.has(name)) continue
      const start = (match.index ?? 0) + match[1].length
      if (start > cursor)
        segments.push({ type: 'text', text: text.slice(cursor, start) })
      segments.push({ type: 'skill', name })
      cursor = start + name.length + 2
    }
  if (cursor < text.length)
    segments.push({ type: 'text', text: text.slice(cursor) })
  return segments
}

// Markdown never treats private-use characters or hex digits as syntax, so a
// placeholder survives parsing as text in whatever block the tag sat in.
const OPEN = '\uE000'
const CLOSE = '\uE001'
const PLACEHOLDER_RE = /\uE000([0-9a-f]+(?:\.[0-9a-f]+)*)\uE001/g

const encodeName = (name: string) =>
  Array.from(name, (char) => char.codePointAt(0)!.toString(16)).join('.')

const decodeName = (encoded: string) =>
  String.fromCodePoint(...encoded.split('.').map((hex) => parseInt(hex, 16)))

/**
 * Replaces known skill tags with placeholders before markdown parsing, so
 * `<code-review>` does not start an HTML block that swallows the paragraph.
 */
export function encodeSkillTags(
  text: string,
  names: ReadonlySet<string>,
): string {
  if (!names.size || !hasSkillTagCandidate(text)) return text
  return splitSkillTags(text, names)
    .map((segment) =>
      segment.type === 'text'
        ? segment.text
        : `${OPEN}${encodeName(segment.name)}${CLOSE}`,
    )
    .join('')
}

/** Splits encoded text back into plain runs and skill names. */
export function decodeSkillTags(text: string): SkillTagSegment[] {
  const segments: SkillTagSegment[] = []
  let cursor = 0
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const start = match.index ?? 0
    if (start > cursor)
      segments.push({ type: 'text', text: text.slice(cursor, start) })
    segments.push({ type: 'skill', name: decodeName(match[1]) })
    cursor = start + match[0].length
  }
  if (cursor < text.length)
    segments.push({ type: 'text', text: text.slice(cursor) })
  return segments
}

/** Restores the literal `<name>` text, for code where a tag is not a chip. */
export function restoreSkillTags(text: string): string {
  return text.replace(PLACEHOLDER_RE, (_match, encoded: string) => {
    return `<${decodeName(encoded)}>`
  })
}

interface MarkdownNode {
  type: string
  value?: string
  url?: string
  alt?: string | null
  title?: string | null
  children?: MarkdownNode[]
  data?: { hName?: string; hProperties?: Record<string, unknown> }
}

/** The element name a skill chip reaches the markdown components as. */
export const SKILL_TAG_ELEMENT = 'alma-skill'

function transformSkillTags(node: MarkdownNode) {
  if (
    node.type === 'code' ||
    node.type === 'inlineCode' ||
    node.type === 'html'
  ) {
    if (node.value) node.value = restoreSkillTags(node.value)
    return
  }
  // Attribute text (link targets, image alt text) has no room for a chip.
  for (const key of ['url', 'alt', 'title'] as const) {
    const value = node[key]
    if (typeof value === 'string') node[key] = restoreSkillTags(value)
  }
  if (!node.children) return
  const next: MarkdownNode[] = []
  for (const child of node.children) {
    if (child.type !== 'text' || !child.value) {
      transformSkillTags(child)
      next.push(child)
      continue
    }
    for (const segment of decodeSkillTags(child.value))
      next.push(
        segment.type === 'text'
          ? { type: 'text', value: segment.text }
          : {
              type: 'skillTag',
              children: [],
              data: {
                hName: SKILL_TAG_ELEMENT,
                hProperties: { dataSkill: segment.name },
              },
            },
      )
  }
  node.children = next
}

/** Turns placeholders from `encodeSkillTags` into chip elements. */
export default function remarkSkillTags() {
  return (tree: MarkdownNode) => transformSkillTags(tree)
}
