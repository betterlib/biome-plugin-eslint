import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
import { Linter } from 'eslint/universal'
import { normalize } from 'pathe'
import { parseComponentScripts } from './component-parsers'
import { addEmbeddedCodeRule, isPartOfComponent, isReliableRule } from './embedded-code'
import { createLoopDetection } from './fixes'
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
 * Returns `linter.verify()` for a fixed config, without the disabled rules, those that fail and those
 * that are not reliable for a part of a component.
 *
 * ESLint does not report comments for rules that the filter leaves out as unused, but does so for
 * rules that a config turns off.
 *
 * ESLint merges and validates a plain config again on every call, but uses a config array that it
 * has already prepared as is. This keeps the one from the first call. If ESLint renames the method
 * that receives it, linting is slower but reports the same.
 */
const createVerify = (linter: Linter, configs: Linter.Config[], disabledRules: string[]) => {
  const disabled = new Set(disabledRules)
  let activeConfigs = configs
  const internals = linter as ConfigArrayLinter
  const verifyWithConfigArray = internals._verifyWithFlatConfigArray
  if (verifyWithConfigArray) {
    internals._verifyWithFlatConfigArray = (text, configArray, ...rest) => {
      activeConfigs = configArray
      return verifyWithConfigArray.call(linter, text, configArray, ...rest)
    }
  }
  return (text: string, filename: string, isPart: boolean) =>
    skipFailingRules((isWorking) => {
      const ruleFilter = (rule: { ruleId: string }) =>
        !disabled.has(rule.ruleId) && isReliableRule(rule.ruleId, isPart) && isWorking(rule)
      // `ruleFilter` is missing from ESLint's types for `verify()`.
      const options = { filename, ruleFilter }
      return linter.verify(text, activeConfigs, options)
    })
}

// Biome checks a file again after each fix. ESLint needs at most 10 passes for all of them.
const MAX_SEPARATE_FIXES = 10

/** Returns the fixes to offer for each message. */
const selectFixes = (messages: Linter.LintMessage[]) => {
  const fixes = new Map(
    messages.flatMap((message) => (message.fix ? [[message, [message.fix]]] : [])),
  )
  if (fixes.size <= MAX_SEPARATE_FIXES) return fixes
  const [firstMessage] = fixes.keys()
  return fixes.set(firstMessage, [...fixes.values()].flat())
}

const query = ast('JS_MODULE', 'JS_SCRIPT', 'TS_DECLARATION_MODULE')

let unfinishedFile: string | undefined

/** Creates a Biome lint rule that runs ESLint with a flat config. */
export const createEslintRule = (
  config: Linter.Config | Linter.Config[],
  { disabledRules = [] }: EslintRuleOptions = {},
) => {
  const linter = new Linter({ cwd: cwd() })
  const configs = addEmbeddedCodeRule(
    trackRules(parseComponentScripts(disableTypeInformation([config].flat())), disabledRules),
  )
  const verify = createVerify(linter, configs, disabledRules)
  const isLoop = createLoopDetection()
  return defineRule({
    query,
    run: (rootNode, { filePath, sourceType }) => {
      unfinishedFile = filePath
      try {
        const source = restoreSource(rootNode)
        // `node:path` and `process.cwd()` use slashes here, so rules expect them in the file name too.
        const { failures, limitations, messages } = verify(
          source.text,
          normalize(filePath),
          isPartOfComponent(sourceType),
        )
        for (const [ruleId, error] of failures) {
          const reason = error instanceof Error ? error.message : error
          const text = `Rule "${ruleId}" failed: ${reason}`
          registerDiagnostic(source.elementAt({ line: 1, column: 1 }), 'error', text)
        }
        for (const [ruleId, { message }] of limitations) {
          const text = `Rule "${ruleId}" may miss problems or report wrong ones: ${message}`
          registerDiagnostic(source.elementAt({ line: 1, column: 1 }), 'warning', text)
        }
        const fixes = selectFixes(isLoop(filePath, source.text) ? [] : messages)
        for (const message of messages) {
          if (isUnmatchedFile(message)) continue
          // Biome can only point to the start of a token or comment.
          const position = !source.startsElement(message) && `at ${message.line}:${message.column}`
          const details = [message.ruleId, position].filter(Boolean).join(' ')
          const text = details ? `${message.message} (${details})` : message.message
          const messageFixes = fixes.get(message)
          const mutation = messageFixes && source.createFix(messageFixes)
          registerDiagnostic(
            source.elementAt(message),
            toBiomeSeverity(message.severity),
            text,
            mutation && {
              kind: 'safe',
              message:
                messageFixes.length > 1
                  ? `Apply all ${messageFixes.length} ESLint fixes of this file.`
                  : 'Apply the ESLint fix.',
              mutation,
            },
          )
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
