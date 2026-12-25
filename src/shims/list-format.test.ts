import { describe, expect, it } from 'vitest'
import { formatList } from './list-format'

const lists = [[], ['a'], ['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']]

describe.each(['conjunction', 'disjunction', 'unit'] as const)('%s', (type) => {
  it.each(['long', 'short', 'narrow'] as const)('joins %s lists like Intl.ListFormat', (style) => {
    const expected = new Intl.ListFormat('en-US', { style, type })

    expect(lists.map((list) => formatList(list, 'en-US', { style, type }))).toEqual(
      lists.map((list) => expected.format(list)),
    )
  })
})

it('fails for languages that join lists in another way', () => {
  expect(() => formatList(['a', 'b'], 'en-GB')).toThrow('are not available in Biome plugins.')
})
