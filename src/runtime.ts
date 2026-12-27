import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
import { Linter } from 'eslint/universal'
import { normalize } from 'pathe'
import { toBiomeSeverity } from './severity'
import { cwd } from './shims/process'
import { skipFailingRules } from './skip-failing-rules'
import { restoreSource } from './source'
import { trackRules } from './track-rules'

type EslintRuleOptions = {
  /** Rules to turn off, whatever the config says. */
  disabledRules?: string[]
}

// ESLint reports a file that no config object matches as a warning on line 0 without a rule.
const isUnmatchedFile = ({ ruleId, fatal, line }: Linter.LintMessage) =>
  ruleId === null && !fatal && line === 0

const disableRules = (config: Linter.Config[], rules: string[]): Linter.Config[] => [
  ...config,
  {
    // Directives for the disabled rules would otherwise be reported as unused.
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
      // ESLint versions without this option reject it, so only override it where it is in use.
      ...(config.some(({ linterOptions }) => linterOptions?.reportUnusedInlineConfigs) && {
        reportUnusedInlineConfigs: 'off',
      }),
    },
    rules: Object.fromEntries(rules.map((id) => [id, 'off'])),
  },
]

// Parsers read the whole project to provide type information, which cannot work inside Biome. The
// options are those that typescript-eslint sets in its `disableTypeChecked` config.
const disableTypeInformation = (config: Linter.Config[]): Linter.Config[] =>
  config.some(({ languageOptions }) => {
    const options: Linter.ParserOptions = languageOptions?.parserOptions ?? {}
    return options.program || options.project || options.projectService
  })
    ? [
        ...config,
        {
          languageOptions: {
            parserOptions: { program: null, project: false, projectService: false },
          },
        },
      ]
    : config

type ConfigArrayLinter = {
  _verifyWithFlatConfigArray?: (
    text: string,
    configs: Linter.Config[],
    ...rest: unknown[]
  ) => unknown
}

/**
 * Returns `linter.verify()` for a fixed config, without the rules that fail.
 *
 * ESLint merges and validates a plain config again on every call, but uses a config array that it
 * has already prepared as is. This keeps the one from the first call. If ESLint renames the method
 * that receives it, linting is slower but reports the same.
 */
const createVerify = (linter: Linter, configs: Linter.Config[]) => {
  let activeConfigs = configs
  const internals = linter as ConfigArrayLinter
  const verifyWithConfigArray = internals._verifyWithFlatConfigArray
  if (verifyWithConfigArray) {
    internals._verifyWithFlatConfigArray = (text, configArray, ...rest) => {
      activeConfigs = configArray
      return verifyWithConfigArray.call(linter, text, configArray, ...rest)
    }
  }
  return (text: string, filename: string) =>
    skipFailingRules((ruleFilter) => {
      // `ruleFilter` is missing from ESLint's types for `verify()`.
      const options = { filename, ruleFilter }
      return linter.verify(text, activeConfigs, options)
    })
}

const query = ast('JS_MODULE', 'JS_SCRIPT', 'TS_DECLARATION_MODULE')

let unfinishedFile: string | undefined

/** Creates a Biome lint rule that runs ESLint with a flat config. */
export const createEslintRule = (
  config: Linter.Config | Linter.Config[],
  { disabledRules = [] }: EslintRuleOptions = {},
) => {
  const linter = new Linter({ cwd: cwd() })
  const configs = trackRules(disableTypeInformation([config].flat()))
  const verify = createVerify(
    linter,
    disabledRules.length > 0 ? disableRules(configs, disabledRules) : configs,
  )
  return defineRule({
    query,
    run: (rootNode, { filePath }) => {
      unfinishedFile = filePath
      try {
        const source = restoreSource(rootNode)
        // `node:path` and `process.cwd()` use slashes here, so rules expect them in the file name too.
        const { failures, limitations, messages } = verify(source.text, normalize(filePath))
        for (const [ruleId, error] of failures) {
          const reason = error instanceof Error ? error.message : error
          const text = `Rule "${ruleId}" failed: ${reason}`
          registerDiagnostic(source.elementAt({ line: 1, column: 1 }), 'error', text)
        }
        for (const [ruleId, { message }] of limitations) {
          const text = `Rule "${ruleId}" may miss problems or report wrong ones: ${message}`
          registerDiagnostic(source.elementAt({ line: 1, column: 1 }), 'warning', text)
        }
        for (const message of messages) {
          if (isUnmatchedFile(message)) continue
          // Biome can only point to the start of a token or comment.
          const position = !source.startsElement(message) && `at ${message.line}:${message.column}`
          const details = [message.ruleId, position].filter(Boolean).join(' ')
          const text = details ? `${message.message} (${details})` : message.message
          registerDiagnostic(source.elementAt(message), toBiomeSeverity(message.severity), text)
        }
      } finally {
        unfinishedFile = undefined
      }
    },
  })
}

/**
 * Explains why ESLint did not finish a file. Biome's JavaScript engine stops a rule that reaches its
 * recursion limit without running `catch` or `finally`, so only another rule can report it.
 *
 * Biome runs rules in the order of their export names, so export this one after the ESLint rule.
 */
export const eslintLimit = defineRule({
  query,
  run: (rootNode, { filePath }) => {
    if (unfinishedFile !== filePath) return
    unfinishedFile = undefined
    const text =
      'ESLint did not check this file, because its code is nested too deeply or contains a very long expression for the JavaScript engine of Biome.'
    registerDiagnostic(rootNode, 'error', text)
  },
})
