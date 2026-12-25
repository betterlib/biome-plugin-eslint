/**
 * Escapes the punctuation inside character classes of a pattern for the `v` flag.
 *
 * @example
 * escapeClassPunctuation('[!.?]$') // => '[\\!\\.\\?]$'
 */
export const escapeClassPunctuation = (pattern: string) => {
  const tokens = pattern.match(/\\[pPqu]\{[^}]*\}|\\.|&&|--|./gsu) ?? []
  let depth = 0
  return tokens
    .map((token, index) => {
      if (token === '[') depth++
      if (token === ']') depth--
      const isNegation = token === '^' && tokens[index - 1] === '['
      const isPunctuation = depth > 0 && /^[!#$%&*+,.:;<=>?@^`~]$/.test(token)
      return isPunctuation && !isNegation ? `\\${token}` : token
    })
    .join('')
}

const NativeRegExp = RegExp

/**
 * `RegExp` that also accepts classes such as `[,;]` with the `v` flag. Biome's engine rejects two
 * different punctuation characters in a row, although only a repeated one is an error.
 */
export const PatchedRegExp: RegExpConstructor = new Proxy(NativeRegExp, {
  construct: (target, args, newTarget) => {
    const prototypeOwner = newTarget === PatchedRegExp ? target : newTarget
    try {
      return Reflect.construct(target, args, prototypeOwner)
    } catch (error) {
      const [pattern, flags] = args
      if (typeof pattern !== 'string' || !String(flags).includes('v')) throw error
      return Reflect.construct(target, [escapeClassPunctuation(pattern), flags], prototypeOwner)
    }
  },
  apply: (_target, _thisArgument, args) =>
    Reflect.construct(PatchedRegExp, args.length > 0 ? args : ['']),
})
