import { Linter } from 'eslint/universal'

type ParseOptions = Linter.ParserOptions & {
  filePath?: string
  parser?: unknown
  svelteConfig?: unknown
}

const COMPONENT_FILE = /\.(?:astro|svelte|vue)$/

const getName = (parser: Linter.Parser) => parser.meta?.name

const isParser = (value: unknown): value is Linter.Parser =>
  typeof value === 'object' && value !== null && ('parse' in value || 'parseForESLint' in value)

// ESLint does not export its default parser, but passes it to rules.
const findDefaultParser = () => {
  const parsers: unknown[] = []
  new Linter().verify('', {
    plugins: {
      internal: {
        rules: {
          'find-parser': {
            create: ({ languageOptions }) => {
              parsers.push(languageOptions.parser)
              return {}
            },
          },
        },
      },
    },
    rules: { 'internal/find-parser': 'error' },
  })
  return parsers.find(isParser)
}

const parseWith = (parser: Linter.Parser, code: string, options: ParseOptions) =>
  'parseForESLint' in parser
    ? parser.parseForESLint(code, options)
    : { ast: parser.parse(code, options) }

/**
 * Lets the parsers for Vue, Svelte and Astro files parse the scripts of these files, because Biome
 * does not pass the whole file to plugins.
 *
 * The parser in `parserOptions.parser` parses the scripts, as in Node.js. If that is not one parser
 * for every language, typescript-eslint does so if the config contains it, because these parsers do
 * not know the language of the script.
 */
export const parseComponentScripts = (configs: Linter.Config[]): Linter.Config[] => {
  const parsers = configs.flatMap(({ languageOptions }) => {
    const { parser: nested }: ParseOptions = languageOptions?.parserOptions ?? {}
    const byLanguage = isParser(nested) ? [] : Object.values(Object(nested))
    return [languageOptions?.parser, nested, ...byLanguage].filter(isParser)
  })
  let fallback: Linter.Parser | undefined
  const findFallback = () => {
    fallback ??=
      parsers.find((parser) => getName(parser) === 'typescript-eslint/parser') ??
      findDefaultParser()
    return fallback
  }

  const parseScripts = (parser: Linter.Parser): Linter.Parser => ({
    ...parser,
    parseForESLint: (code: string, parserOptions: ParseOptions = {}) => {
      // Without this option, svelte-eslint-parser looks for the file svelte.config.js.
      const options = { ...parserOptions, svelteConfig: parserOptions.svelteConfig ?? {} }
      const { filePath = '' } = options
      if (!COMPONENT_FILE.test(filePath)) return parseWith(parser, code, options)
      const scriptParser = isParser(options.parser) ? options.parser : findFallback()
      if (!scriptParser) return parseWith(parser, code, options)
      if (getName(parser) === 'astro-eslint-parser') return parseWith(scriptParser, code, options)
      // These parsers parse only a script if the file name says so, and also provide the services
      // that rules for components need.
      const scriptOptions = { ...options, filePath: `${filePath}.js`, parser: scriptParser }
      return parseWith(parser, code, scriptOptions)
    },
  })

  const replacements = new Map<unknown, Linter.Parser>(
    parsers
      .filter((parser) => /^(?:astro|svelte|vue)-eslint-parser$/.test(getName(parser) ?? ''))
      .map((parser) => [parser, parseScripts(parser)]),
  )
  return configs.map((config) => {
    const parser = replacements.get(config.languageOptions?.parser)
    return parser ? { ...config, languageOptions: { ...config.languageOptions, parser } } : config
  })
}
