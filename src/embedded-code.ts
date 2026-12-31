import type { JsFileSource } from '@biomejs/runtime/plugin'
import type { Linter, Rule } from 'eslint'

/** Returns whether other parts of the file, which plugins cannot see, may use the variables. */
export const isPartOfComponent = ({ embeddingKind }: JsFileSource) =>
  embeddingKind.kind !== 'none' &&
  !(embeddingKind.kind === 'svelte' && embeddingKind.fileKind === 'sourceModule')

const MARK_RULE_ID = 'biome-plugin-eslint/mark-top-level-variables'

/**
 * Rules that need every assignment or declaration of the file, and report variables even if they are
 * marked as used. The fix of `prefer-const` would break variables that a template assigns.
 */
const UNRELIABLE_RULES = new Set(['no-undef', 'no-unassigned-vars', 'prefer-const'])

// ESLint and typescript-eslint also support this mark for variables that other rules know to be used.
const markTopLevelVariables: Rule.RuleModule = {
  create: ({ sourceCode }) => {
    const { ast, scopeManager } = sourceCode
    const topLevelScopes = scopeManager.scopes.filter(({ block }) => block === ast)
    for (const { name } of topLevelScopes.flatMap(({ variables }) => variables)) {
      sourceCode.markVariableAsUsed(name, ast)
    }
    return {}
  },
}

/** Adds the rule that `isReliableRule` turns on for the scripts of components. */
export const addEmbeddedCodeRule = (configs: Linter.Config[]): Linter.Config[] => [
  ...configs,
  {
    plugins: {
      'biome-plugin-eslint': { rules: { 'mark-top-level-variables': markTopLevelVariables } },
    },
    rules: { [MARK_RULE_ID]: 'error' },
  },
]

/** Returns whether to run a rule, depending on whether the code is only a part of a component. */
export const isReliableRule = (ruleId: string, isPart: boolean) =>
  isPart ? !UNRELIABLE_RULES.has(ruleId) : ruleId !== MARK_RULE_ID
