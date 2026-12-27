import type { BuildPluginResult } from './build-plugin'

const formatSection = (heading: string, lines: string[]) =>
  lines.length === 0 ? [] : [`${heading}\n${lines.map((line) => `  ${line}`).join('\n')}`]

export const formatResult = ({
  biomeRules,
  nodeModules,
  otherFileRules,
  outfile,
  rules,
  typeAwareRules,
}: BuildPluginResult) =>
  [
    `Built ${outfile} with ${rules.length} ESLint rules.`,
    ...formatSection(
      'Left to Biome. Enable these rules in your Biome config, or pass --keep-biome-rules:',
      Object.entries(biomeRules).map(([id, biomeRule]) => `${id} -> ${biomeRule}`),
    ),
    ...formatSection('Skipped, because they need type information:', typeAwareRules),
    ...formatSection(
      'Skipped, because Biome only passes JavaScript and TypeScript to plugins:',
      otherFileRules,
    ),
    ...formatSection(
      'These packages import Node.js modules. Rules that need them fail or miss problems in Biome:',
      Object.entries(nodeModules).map(([name, ids]) => `${name}: ${ids.join(', ')}`),
    ),
  ].join('\n\n')
