import { createUnavailableError } from './unavailable'

type ListFormatOptions = Pick<Intl.ListFormatOptions, 'style' | 'type'>

const getSeparators = ({ style = 'long', type = 'conjunction' }: ListFormatOptions) => {
  if (type === 'unit' && style === 'narrow') return { pair: ' ', middle: ' ', last: ' ' }
  if (type === 'unit' || (type === 'conjunction' && style === 'narrow')) {
    return { pair: ', ', middle: ', ', last: ', ' }
  }
  const word = type === 'disjunction' ? 'or' : style === 'short' ? '&' : 'and'
  return { pair: ` ${word} `, middle: ', ', last: `, ${word} ` }
}

/**
 * Joins the items like `Intl.ListFormat` for American English. Throws for other languages.
 *
 * @example
 * formatList(['a', 'b', 'c'], 'en-US', { type: 'disjunction' }) // => 'a, b, or c'
 */
export const formatList = (
  items: Iterable<string>,
  locales: string | string[] = [],
  options: ListFormatOptions = {},
) => {
  const [locale = 'en-US'] = [locales].flat()
  if (!/^en(?:-US)?$/i.test(locale)) {
    throw createUnavailableError(`Formatting lists in the locale ${locale}`)
  }
  const { pair, middle, last } = getSeparators(options)
  const list = [...items]
  if (list.length <= 2) return list.join(pair)
  return `${list.slice(0, -1).join(middle)}${last}${list.at(-1)}`
}
