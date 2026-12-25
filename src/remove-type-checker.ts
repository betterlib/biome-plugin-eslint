import { type AnyNode, type FunctionDeclaration, parse, type Statement, tokTypes } from 'acorn'

// Everything that needs type information starts here. Such rules are not supported.
const TYPE_CHECKER = ['createTypeChecker', 'createProgram']

type Name = { start: number; value: string; isVariable: boolean }

const isNode = (value: unknown): value is AnyNode =>
  value instanceof Object && 'type' in value && typeof value.type === 'string'

const isFunction = (node: AnyNode): node is FunctionDeclaration =>
  node.type === 'FunctionDeclaration'

const parseWithNames = (source: string) => {
  const names: Name[] = []
  let isProperty = false
  const program = parse(source, {
    ecmaVersion: 'latest',
    onToken: (token) => {
      const isName = token.type === tokTypes.name
      if (isName || token.type === tokTypes.string) {
        const { value } = token as unknown as { value: string }
        names.push({ isVariable: isName && !isProperty, start: token.start, value })
      }
      isProperty = token.type === tokTypes.dot || token.type === tokTypes.questionDot
    },
    sourceType: 'module',
  })
  return { names, program }
}

// Finds the body of the function around the type checker, which is the module of TypeScript.
const findModule = (node: AnyNode): Statement[] | undefined => {
  if (node.type === 'BlockStatement') {
    const functions = new Set(node.body.filter(isFunction).map(({ id }) => id.name))
    if (TYPE_CHECKER.every((name) => functions.has(name))) return node.body
  }
  for (const child of Object.values(node).flat().filter(isNode)) {
    // Smaller nodes cannot contain TypeScript. Visiting all of them takes longer than parsing.
    const found = child.end - child.start > 1_000_000 ? findModule(child) : undefined
    if (found) return found
  }
}

// Matches `__export(target, { name: () => name })`, by which esbuild defines the exports.
const getExports = (node: AnyNode) => {
  if (node.type !== 'ExpressionStatement' || node.expression.type !== 'CallExpression') return []
  const { arguments: values, callee } = node.expression
  if (callee.type !== 'Identifier' || !/^__export\d*$/.test(callee.name)) return []
  return values[1]?.type === 'ObjectExpression' ? values[1].properties : []
}

/**
 * Removes the type checker of TypeScript from a bundle, and all functions of TypeScript that nothing
 * else uses.
 *
 * Biome compiles the whole plugin in every thread, so unused code costs time and memory. A removed
 * function throws when it is called, for example because its name was put together from strings.
 *
 * Returns the source unchanged if it does not contain TypeScript.
 */
export const removeTypeChecker = (source: string) => {
  if (!TYPE_CHECKER.every((name) => source.includes(`function ${name}(`))) return source
  const { names, program } = parseWithNames(source)
  const body = findModule(program)
  if (!body) return source

  const exported = body.flatMap(getExports)
  const exportNames = new Set<Name>()
  const namesByNode = new Map<AnyNode, string[]>()
  let index = 0
  for (const statement of body) {
    const nodes = getExports(statement)
    for (const node of nodes.length > 0 ? nodes : [statement]) {
      const found: string[] = []
      for (; index < names.length && names[index].start < node.end; index++) {
        if (names[index].start < node.start) continue
        if (nodes.length > 0) exportNames.add(names[index])
        if (names[index].isVariable) found.push(names[index].value)
      }
      namesByNode.set(node, found)
    }
  }
  const [{ start }] = body
  const end = body[body.length - 1].end
  // Inside TypeScript, a plain name is the variable itself and not its export.
  const usedNames = new Set(
    names
      .filter((name) => !exportNames.has(name))
      .filter((name) => !name.isVariable || name.start < start || name.start >= end)
      .map(({ value }) => value),
  )

  const functions = new Map(body.filter(isFunction).map((node) => [node.id.name, node]))
  const reachable = new Set<string>()
  const pending: AnyNode[] = [
    ...body.filter((node) => !isFunction(node) && getExports(node).length === 0),
    ...exported.filter((node) => {
      const [name] = namesByNode.get(node) ?? []
      return name === undefined || usedNames.has(name)
    }),
  ]
  for (let node = pending.pop(); node; node = pending.pop()) {
    for (const name of namesByNode.get(node) ?? []) {
      const found = functions.get(name)
      if (!found || reachable.has(name) || TYPE_CHECKER.includes(name)) continue
      reachable.add(name)
      pending.push(found)
    }
  }

  let position = 0
  const parts = [...functions].map(([name, node]) => {
    if (reachable.has(name)) return ''
    const before = source.slice(position, node.start)
    position = node.end
    return `${before}function ${name}() { throw new Error("${name}() of TypeScript is not available in Biome.") }`
  })
  return parts.join('') + source.slice(position)
}
