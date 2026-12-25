import {
  type AnyNode,
  type FunctionDeclaration,
  type Function as FunctionNode,
  parse,
  type Token,
  tokTypes,
} from 'acorn'

const isNode = (value: unknown): value is AnyNode =>
  value instanceof Object && 'type' in value && typeof value.type === 'string'

const getChildren = (node: AnyNode) => Object.values(node).flat().filter(isNode)

// A variable that is declared here lives as long as the function. In a block, such as the body of a
// loop, every run creates another function.
const isFunctionScope = (node: AnyNode, parent: AnyNode | undefined) =>
  node.type === 'Program' ||
  (node.type === 'BlockStatement' && parent !== undefined && 'params' in parent)

type LargeFunction = { node: FunctionDeclaration; scope: AnyNode }

// Skips small nodes, which cannot contain a large function. Visiting them takes longer than parsing.
const findLargeFunctions = (
  scope: AnyNode,
  parent: AnyNode | undefined,
  minimumLength: number,
): LargeFunction[] =>
  getChildren(scope)
    .filter(({ end, start }) => end - start >= minimumLength)
    .flatMap((node) => {
      const isReplaceable =
        node.type === 'FunctionDeclaration' &&
        node.id &&
        !node.async &&
        !node.generator &&
        isFunctionScope(scope, parent)
      const nested = findLargeFunctions(node, scope, minimumLength)
      return isReplaceable ? [{ node: node as FunctionDeclaration, scope }, ...nested] : nested
    })

const countParameters = ({ params }: FunctionNode) => {
  const index = params.findIndex(
    ({ type }) => type === 'AssignmentPattern' || type === 'RestElement',
  )
  return index < 0 ? params.length : index
}

// These can name a property, but not a variable in a module.
const RESERVED_NAMES = new Set([
  ...Object.values(tokTypes).map(({ keyword }) => keyword),
  ...'await enum implements interface let package private protected public static yield'.split(' '),
])

type Name = { start: number; value: string }

const parseWithNames = (source: string) => {
  const names: Name[] = []
  let previous: Token | undefined
  const program = parse(source, {
    ecmaVersion: 'latest',
    onToken: (token) => {
      const isProperty = previous?.type === tokTypes.dot || previous?.type === tokTypes.questionDot
      if (token.type === tokTypes.name && !isProperty) names.push(token as Token & Name)
      previous = token
    },
    sourceType: 'module',
  })
  return { names: names.filter(({ value }) => !RESERVED_NAMES.has(value)), program }
}

const removeNested = (functions: LargeFunction[]) => {
  let end = 0
  // The outer function comes first.
  return functions.filter(({ node }) => {
    if (node.start < end) return false
    end = node.end
    return true
  })
}

// Returns the names inside each function that also occur outside of all of them. Every variable that
// is declared around a function is among them.
const getOuterNames = (names: Name[], functions: LargeFunction[]) => {
  const outside = new Set<string>()
  const inside = functions.map(() => new Set<string>())
  let index = 0
  for (const { start, value } of names) {
    while (index < functions.length && functions[index].node.end <= start) index++
    const isInside = index < functions.length && functions[index].node.id.end <= start
    const found = isInside ? inside[index] : outside
    found.add(value)
  }
  return inside.map((found) => [...found].filter((value) => outside.has(value)))
}

/**
 * Turns large functions into strings, which are compiled when the function is called first.
 *
 * Biome's engine compiles the whole plugin in every thread, although large functions such as the
 * type checker of TypeScript never run. A direct `eval()` keeps the scope of the function.
 *
 * Biome's engine (Boa 0.22) stores a variable where inner functions can read it if one of them uses
 * its name. The arrow function at the end never runs, but uses the names of all outer variables for
 * that reason. One use is enough for all functions of a scope.
 *
 * An `eval()` would make the engine store all variables of all functions around it that way, which
 * slows them down. It ignores an `eval()` in a method.
 *
 * @example
 * makeLargeFunctionsLazy('const one = 1; function add(a) { return a + one }', 0)
 * // => 'const one = 1; var add$lazy; function add($0) { return (add$lazy ??= ({ load() { return eval("(function(a) { return a + one })") } }).load()).apply(this, arguments); () => [add, one] }'
 */
export const makeLargeFunctionsLazy = (source: string, minimumLength: number) => {
  const { names, program } = parseWithNames(source)
  const functions = removeNested(
    findLargeFunctions(program, undefined, minimumLength).filter(
      // The replacement calls the function without `new`, and its parameters are `$0`, `$1` and so on.
      ({ node }) => !/new\.target|\$\d/.test(source.slice(node.start, node.end)),
    ),
  )
  const outerNames = getOuterNames(names, functions)
  const usedNames = new Map<AnyNode, Set<string>>()
  let end = 0
  const parts = functions.map(({ node, scope }, index) => {
    const { name } = node.id
    const before = source.slice(end, node.start)
    end = node.end
    const used = usedNames.get(scope) ?? new Set()
    usedNames.set(scope, used)
    const newNames = outerNames[index].filter((outerName) => !used.has(outerName))
    for (const newName of newNames) used.add(newName)
    const code = JSON.stringify(`(function${source.slice(node.id.end, node.end)})`)
    const parameters = Array.from({ length: countParameters(node) }, (_, number) => `$${number}`)
    return `${before}var ${name}$lazy; function ${name}(${parameters.join(', ')}) { return (${name}$lazy ??= ({ load() { return eval(${code}) } }).load()).apply(this, arguments); () => [${newNames.join(', ')}] }`
  })
  return parts.join('') + source.slice(end)
}
