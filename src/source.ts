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

/** Rebuilds a file's source text and maps ESLint locations back to Biome's syntax tree. */
export const restoreSource = (root: JsAstNode) => {
  const segments: Segment[] = []
  const parts: string[] = []
  let length = 0
  for (const token of collectTokens(root)) {
    for (const element of [...token.leadingTrivia(), token, ...token.trailingTrivia()]) {
      segments.push({ start: length, element })
      parts.push(element.text)
      length += element.text.length
    }
  }
  const text = parts.join('')

  // ESLint does not count the BOM as a column.
  const lineStarts = [text.startsWith(BOM) ? BOM.length : 0]
  for (const lineBreak of text.matchAll(/\r\n|[\r\n\u2028\u2029]/g)) {
    lineStarts.push(lineBreak.index + lineBreak[0].length)
  }

  // Rules may report a line outside the file, such as 0 for a problem with the whole file.
  const toOffset = (line: number, column: number) =>
    lineStarts[Math.min(Math.max(line, 1), lineStarts.length) - 1] + Math.max(column, 1) - 1

  /** Returns the node that spans exactly `location`, or else the token or trivia at its start. */
  const elementAt = ({ line, column, endLine, endColumn }: SourceLocation) => {
    const start = toOffset(line, column)
    const { start: segmentStart, element } = findSegment(segments, start)
    if ('isComment' in element || segmentStart !== start) return element
    if (endLine === undefined || endColumn === undefined) return element
    return findAncestorWithText(element, text.slice(start, toOffset(endLine, endColumn))) ?? element
  }

  return { text, elementAt }
}
