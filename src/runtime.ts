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
    linterOptions: { reportUnusedDisableDirectives: 'off', reportUnusedInlineConfigs: 'off' },
    rules: Object.fromEntries(rules.map((id) => [id, 'off'])),
  },
]

/** Creates a Biome lint rule that runs ESLint with a flat config. */
export const createEslintRule = (
  config: Linter.Config | Linter.Config[],
  { root = '.', disabledRules = [] }: EslintRuleOptions = {},
) => {
  const linter = new Linter({ cwd: resolveFromPlugin(root) })
  const configs = [config].flat()
  const activeConfigs = disabledRules.length > 0 ? disableRules(configs, disabledRules) : configs
  return defineRule({
    query: ast('JS_MODULE', 'JS_SCRIPT', 'TS_DECLARATION_MODULE'),
    run: (rootNode, { filePath }) => {
      const source = restoreSource(rootNode)
      const messages = linter.verify(source.text, activeConfigs, { filename: filePath })
      for (const message of messages) {
        if (isUnmatchedFile(message)) continue
        const text = message.ruleId ? `${message.message} (${message.ruleId})` : message.message
        registerDiagnostic(source.elementAt(message), toBiomeSeverity(message.severity), text)
      }
    },
  })
}
