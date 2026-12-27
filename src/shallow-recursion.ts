import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Plugin } from 'esbuild'
import { getRuntimePath } from './runtime-path'

type Edit = { file: RegExp; apply: (source: string) => string | undefined }

const replaceAllOf = (source: string, replacements: [pattern: RegExp, replacement: string][]) =>
  replacements.every(([pattern]) => pattern.test(source))
    ? replacements.reduce(
        (text, [pattern, replacement]) => text.replace(pattern, replacement),
        source,
      )
    : undefined

// Calls itself for every operand of `a + b + c`. Parsers that extend acorn can replace the method to
// add operators, and must then see every call.
const parseOperatorsInLoop: Edit = {
  file: /[\\/]acorn[\\/]dist[\\/]acorn\.m?js$/,
  apply: (source) =>
    replaceAllOf(source, [
      [
        /(\w+(?:\$\d+)?)\.parseExprOp = (function\(left, leftStartPos, leftStartLoc, minPrec, forInit\) \{)(.*?)(return this\.parseExprOp\(node, leftStartPos, leftStartLoc, minPrec, forInit\))(\s*\}\s*\}\s*return left\s*\})/s,
        '$1.parseExprOp = $2 while (true) {$3if (this.parseExprOp !== $1.parseExprOp) { $4 }\nleft = node; continue$5 }',
      ],
    ]),
}

const HANDLERS = [
  /MemberExpression\(node\)\{this\.visit\(node\.object\);if\(node\.computed\)\{this\.visit\(node\.property\);?\}\}/,
  /CallExpression\(node\)\{if\([^{}]*"eval"\)\{this\.currentScope\(\)\.variableScope\.__detectEval\(\);\}this\.visitChildren\(node\);\}/,
]

const analyzeScopesInLoops: Edit = {
  file: /[\\/]eslint-scope[\\/](?:dist[\\/]eslint-scope\.cjs|lib[\\/]referencer\.js)$/,
  apply: (source) => {
    const code = source.replace(/\/\/.*/g, '').replace(/\s/g, '')
    if (!HANDLERS.every((handler) => handler.test(code))) return undefined
    const path = JSON.stringify(getRuntimePath('shims/referencer'))
    return `${source}\nrequire(${path}).visitChainsInLoops(Referencer.prototype)`
  },
}

// The converter of typescript-estree fills the value stack of the engine before it reaches the limit
// for recursion. A generator has its own value stack.
const convertOnSeveralStacks: Edit = {
  file: /[\\/]typescript-estree[\\/]dist[\\/]convert\.js$/,
  apply: (source) => {
    const edited = replaceAllOf(source, [
      [
        /const result = (this\.convertNode\(node, .+\));/,
        `const result = ++conversionDepth % 16 === 0 ? onNewStack(() => $1) : $1;
         conversionDepth--;`,
      ],
    ])
    return (
      edited &&
      `${edited}
      var conversionDepth = 0
      function onNewStack(run) { return (function* () { return run() })().next().value }`
    )
  },
}

const edits = [parseOperatorsInLoop, analyzeScopesInLoops, convertOnSeveralStacks]

/**
 * Lets ESLint check longer expressions, because Biome's JavaScript engine limits recursion.
 *
 * A module whose code does not look as expected stays as it is. It then supports fewer levels, but
 * reports the same.
 */
export const shallowRecursion: Plugin = {
  name: 'shallow-recursion',
  setup: ({ onLoad }) => {
    for (const { file, apply } of edits) {
      onLoad({ filter: file, namespace: 'file' }, async ({ path }) => {
        const contents = apply(await readFile(path, 'utf8'))
        return contents === undefined ? undefined : { contents, resolveDir: dirname(path) }
      })
    }
  },
}
