import type { Rule } from 'eslint'

type Fix = Rule.Fix

/** Positions of a token in the text, with and without the whitespace and comments around it. */
export type TokenRange = { start: number; coreStart: number; coreEnd: number; end: number }

/** Joins the fixes that do not overlap into one. Leaves out the same fixes as ESLint. */
export const mergeFixes = (text: string, fixes: Fix[]): Fix => {
  const sorted = fixes.toSorted((a, b) => a.range[0] - b.range[0] || a.range[1] - b.range[1])
  return sorted.reduce((merged, { range: [start, end], text: newText }) => {
    const [mergedStart, mergedEnd] = merged.range
    return start > mergedEnd
      ? {
          range: [mergedStart, end],
          text: merged.text + text.slice(mergedEnd, start) + newText,
        }
      : merged
  })
}

/**
 * Turns a fix into a change of whole tokens: the token at `anchor` gets the text `anchorText`, and the
 * others from `first` to `last` are removed.
 *
 * Biome removes the whitespace and comments around removed tokens, but always keeps those around a
 * replaced one. So the new text must begin and end with those of the anchor.
 */
export const toTokenChange = (
  text: string,
  tokens: TokenRange[],
  { range, text: newText }: Fix,
) => {
  const [fixStart, fixEnd] = range
  const firstTouched = Math.max(
    tokens.findLastIndex(({ start }) => start <= fixStart),
    0,
  )
  const lastTouched = Math.max(
    tokens.findIndex(({ end }) => end >= fixEnd),
    firstTouched,
  )
  // Tokens further away are only included if no token inside can keep what surrounds it.
  for (let distance = 0; distance < tokens.length; distance++) {
    const first = Math.max(firstTouched - distance, 0)
    const last = Math.min(lastTouched + distance, tokens.length - 1)
    const changed =
      text.slice(tokens[first].start, fixStart) + newText + text.slice(fixEnd, tokens[last].end)
    const canKeepSurroundings = ({ start, coreStart, coreEnd, end }: TokenRange) =>
      coreStart - start + end - coreEnd <= changed.length &&
      changed.startsWith(text.slice(start, coreStart)) &&
      changed.endsWith(text.slice(coreEnd, end))
    const index = tokens.slice(first, last + 1).findIndex(canKeepSurroundings)
    if (index !== -1) {
      const { start, coreStart, coreEnd, end } = tokens[first + index]
      const anchorText = changed.slice(coreStart - start, changed.length - (end - coreEnd))
      return { first, last, anchor: first + index, anchorText }
    }
    if (first === 0 && last === tokens.length - 1) return undefined
  }
  return undefined
}

/**
 * Returns a function that tells whether the text of a file keeps coming back after other texts.
 *
 * Biome fixes a file until no fix is left, so rules that undo each other would never let it finish.
 */
export const createLoopDetection = () => {
  let current = { path: '', text: '' }
  let returns = new Map<string, number>()
  return (path: string, text: string) => {
    if (path !== current.path) returns = new Map()
    // Editors check the same text many times.
    if (path !== current.path || text !== current.text) {
      returns.set(text, (returns.get(text) ?? 0) + 1)
      // Loops are short, so this forgets the oldest texts to save memory.
      if (returns.size > 10) returns.delete(returns.keys().next().value ?? '')
    }
    current = { path, text }
    return (returns.get(text) ?? 0) > 3
  }
}
