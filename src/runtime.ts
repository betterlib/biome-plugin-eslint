import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
import { Linter } from 'eslint/universal'
import { resolveFromPlugin } from './plugin-directory'
import { toBiomeSeverity } from './severity'
import { restoreSource } from './source'

type EslintRuleOptions = {
  /**
   * Directory that `files` and `ignores` patterns are relative to, given relative to the bundled
   * plugin file.
   */
  root?: string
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

type ConfigArrayLinter = {
  _verifyWithFlatConfigArray?: (
    text: string,
    configs: Linter.Config[],
    ...rest: unknown[]
  ) => unknown
}

/**
 * Returns `linter.verify()` for a fixed config.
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
  return (text: string, filename: string) => linter.verify(text, activeConfigs, { filename })
}

/** Creates a Biome lint rule that runs ESLint with a flat config. */
export const createEslintRule = (
  config: Linter.Config | Linter.Config[],
  { root = '.', disabledRules = [] }: EslintRuleOptions = {},
) => {
  const linter = new Linter({ cwd: resolveFromPlugin(root) })
  const configs = [config].flat()
  const verify = createVerify(
    linter,
    disabledRules.length > 0 ? disableRules(configs, disabledRules) : configs,
  )
  return defineRule({
    query: ast('JS_MODULE', 'JS_SCRIPT', 'TS_DECLARATION_MODULE'),
    run: (rootNode, { filePath }) => {
      const source = restoreSource(rootNode)
      for (const message of verify(source.text, filePath)) {
        if (isUnmatchedFile(message)) continue
        const text = message.ruleId ? `${message.message} (${message.ruleId})` : message.message
        registerDiagnostic(source.elementAt(message), toBiomeSeverity(message.severity), text)
      }
    },
  })
}
