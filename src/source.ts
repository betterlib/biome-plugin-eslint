import {
  type AnyJsAstNode,
  createMutation,
  factory,
  type JsAstElement,
  type JsAstNode,
  type JsAstToken,
  type TriviaPiece,
} from '@biomejs/runtime/plugin'
import type { Rule } from 'eslint'
import { mergeFixes, type TokenRange, toTokenChange } from './fixes'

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

const createSegments = (tokens: JsAstToken[]) => {
  const segments: Segment[] = []
  let start = 0
  for (const element of tokens.flatMap(withTrivia)) {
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

const getLength = (elements: readonly { text: string }[]) =>
  elements.reduce((length, { text }) => length + text.length, 0)

const createTokenRanges = (tokens: JsAstToken[]) => {
  const ranges: TokenRange[] = []
  let start = 0
  for (const token of tokens) {
    const coreStart = start + getLength(token.leadingTrivia())
    const coreEnd = coreStart + token.text.length
    const end = coreEnd + getLength(token.trailingTrivia())
    ranges.push({ start, coreStart, coreEnd, end })
    start = end
  }
  return ranges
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
export const restoreSource = (root: AnyJsAstNode) => {
  // `root.text` lacks the trivia around the first and last tokens.
  const text = root
    .childrenWithTokens()
    .flatMap(withTrivia)
    .map((element) => element.text)
    .join('')

  // Visiting every token is slow, so files without diagnostics skip it.
  const getTokens = once(() => collectTokens(root))
  const getSegments = once(() => createSegments(getTokens()))
  const getTokenRanges = once(() => createTokenRanges(getTokens()))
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

  /** Converts fixes of ESLint, without those that overlap an earlier one, to one of Biome. */
  const createFix = (fixes: Rule.Fix[]) => {
    // ESLint does not count the BOM.
    const offset = text.startsWith(BOM) ? BOM.length : 0
    const { range, text: newText } = mergeFixes(text.slice(offset), fixes)
    const change = toTokenChange(text, getTokenRanges(), {
      range: [range[0] + offset, range[1] + offset],
      text: newText,
    })
    if (!change) return undefined
    const { first, last, anchor, anchorText } = change
    const mutation = createMutation(root)
    getTokens()
      .slice(first, last + 1)
      .forEach((token, index) => {
        // Biome writes the text of a token as is and parses the file again, so the kind has no effect.
        if (first + index === anchor) {
          mutation.replaceToken(token, factory.token('IDENT', anchorText))
        } else {
          mutation.removeToken(token)
        }
      })
    return mutation
  }

  return { text, createFix, elementAt, startsElement }
}
