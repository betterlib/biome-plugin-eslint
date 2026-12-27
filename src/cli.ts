#!/usr/bin/env node

import { parseArgs } from 'node:util'
import { type BuildPluginResult, buildPlugin } from './build-plugin'
import { formatResult } from './format-result'

const help = `Usage: biome-plugin-eslint [options]

Builds a Biome plugin from an ESLint flat config.

Options:
  -c, --config <path>      ESLint config to use (default: eslint.config.*)
  -o, --out-file <path>    Plugin file to write (default: biome-eslint.js)
      --keep-biome-rules   Also run the ESLint rules that Biome implements itself
      --quiet              Print only warnings and errors
  -h, --help               Show this help`

const hasEnabledRules = ({ biomeRules, rules, typeAwareRules }: BuildPluginResult) =>
  [...rules, ...typeAwareRules, ...Object.keys(biomeRules)].length > 0

try {
  const { values } = parseArgs({
    options: {
      config: { short: 'c', type: 'string' },
      help: { short: 'h', type: 'boolean' },
      'keep-biome-rules': { type: 'boolean' },
      'out-file': { short: 'o', type: 'string' },
      quiet: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(help)
  } else {
    const result = await buildPlugin({
      config: values.config,
      keepBiomeRules: values['keep-biome-rules'],
      outfile: values['out-file'],
    })
    if (!values.quiet) console.log(formatResult(result))
    if (!hasEnabledRules(result)) {
      console.warn(
        'Warning: The ESLint config enables no rules for JavaScript or TypeScript, so the plugin reports nothing.',
      )
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
