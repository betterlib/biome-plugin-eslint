import type { JsAstElement, JsAstNode, JsAstToken, TriviaPiece } from '@biomejs/runtime/plugin'

type Segment = { start: number; element: JsAstToken | TriviaPiece }

type SourceLocation = { line: number; column: number; endLine?: number; endColumn?: number }

const BOM = '\uFEFF'

const isNode = (element: JsAstElement) => 'childrenWithTokens' in element

// Uses an explicit stack because long operator chains can nest deeper than the engine can recurse.
const collectTokens = (root: JsAstNode) => {
  const tokens: JsAstToken[] = []
  const pending: JsAstElement[] = root.childrenWithTokens().toReversed()
  for (let element = pending.pop(); element; element = pending.pop()) {
    if (isNode(element)) pending.push(...element.childrenWithTokens().toReversed())
    else tokens.push(element)
  }
  return tokens
}

const withTrivia = <E extends JsAstElement>(element: E) => [
  ...element.leadingTrivia(),
  element,
  ...element.trailingTrivia(),
]

const createSegments = (root: JsAstNode) => {
  const segments: Segment[] = []
  let start = 0
  for (const element of collectTokens(root).flatMap(withTrivia)) {
    segments.push({ start, element })
    start += element.text.length
  }
  return segments
}

const findSegment = (segments: Segment[], offset: number) => {
  let low = 0
  let high = segments.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (segments[middle].start <= offset) low = middle
    else high = middle - 1
  }
  return segments[low]
}

const findAncestorWithText = (token: JsAstToken, text: string) =>
  token.parent && [token.parent, ...token.parent.ancestors()].find((node) => node.text === text)

const createLineStarts = (text: string) => [
  // ESLint does not count the BOM as a column.
  text.startsWith(BOM) ? BOM.length : 0,
  ...Array.from(
    text.matchAll(/\r\n|[\r\n\u2028\u2029]/g),
    ({ 0: lineBreak, index }) => index + lineBreak.length,
  ),
]

const once = <T extends object>(create: () => T) => {
  let value: T | undefined
  return () => {
    value ??= create()
    return value
  }
}

/** Rebuilds a file's source text and maps ESLint locations back to Biome's syntax tree. */
export const restoreSource = (root: JsAstNode) => {
  // `root.text` lacks the trivia around the first and last tokens.
  const text = root
    .childrenWithTokens()
    .flatMap(withTrivia)
    .map((element) => element.text)
    .join('')

  // Visiting every token is slow, so files without diagnostics skip it.
  const getSegments = once(() => createSegments(root))
  const getLineStarts = once(() => createLineStarts(text))

  // Rules may report a line outside the file, such as 0 for a problem with the whole file.
  const toOffset = (line: number, column: number) => {
    const lineStarts = getLineStarts()
    return lineStarts[Math.min(Math.max(line, 1), lineStarts.length) - 1] + Math.max(column, 1) - 1
  }

  const startsElement = ({ line, column }: SourceLocation) => {
    const start = toOffset(line, column)
    return findSegment(getSegments(), start).start === start
  }

  /** Returns the node that spans exactly `location`, or else the token or trivia at its start. */
  const elementAt = (location: SourceLocation) => {
    const { line, column, endLine, endColumn } = location
    const start = toOffset(line, column)
    const { element } = findSegment(getSegments(), start)
    if ('isComment' in element || !startsElement(location)) return element
    if (endLine === undefined || endColumn === undefined) return element
    return findAncestorWithText(element, text.slice(start, toOffset(endLine, endColumn))) ?? element
  }

  return { text, elementAt, startsElement }
}
