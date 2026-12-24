import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
import { Linter } from 'eslint/universal'
import { resolveFromPlugin } from './plugin-directory'
import { toBiomeSeverity } from './severity'
import { restoreSource } from './source'

export type EslintRuleOptions = {
  /**
   * Directory that `files` and `ignores` patterns are relative to, given relative to the bundled
   * plugin file. Defaults to the directory of that file.
   */
  root?: string
}

// ESLint reports a file that no config object matches as a warning on line 0 without a rule.
const isUnmatchedFile = ({ ruleId, fatal, line }: Linter.LintMessage) =>
  ruleId === null && !fatal && line === 0

/**
 * Creates a Biome lint rule that runs ESLint with a flat config.
 *
 * Call it in a file bundled with `bundlePlugin()` and export the result, because Biome only
 * registers exported rules.
 *
 * @example
 * import promise from 'eslint-plugin-promise'
 * import { createEslintRule } from 'biome-plugin-eslint/runtime'
 *
 * export const eslint = createEslintRule([promise.configs['flat/recommended']])
 */
export const createEslintRule = (
  config: Linter.Config | Linter.Config[],
  { root = '.' }: EslintRuleOptions = {},
) => {
  const linter = new Linter({ cwd: resolveFromPlugin(root) })
  return defineRule({
    query: ast('JS_MODULE', 'JS_SCRIPT', 'TS_DECLARATION_MODULE'),
    run: (rootNode, { filePath }) => {
      const source = restoreSource(rootNode)
      const messages = linter.verify(source.text, config, { filename: filePath })
      for (const message of messages) {
        if (isUnmatchedFile(message)) continue
        const text = message.ruleId ? `${message.message} (${message.ruleId})` : message.message
        registerDiagnostic(source.elementAt(message), toBiomeSeverity(message.severity), text)
      }
    },
  })
}
