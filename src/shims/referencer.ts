type Node = { type: string; [key: string]: unknown }

type Referencer = {
  __childVisitorKeys?: Record<string, string[] | undefined>
  visit: (node: Node | null | undefined) => void
  visitChildren: (node: Node | null | undefined) => void
  [handler: string]: unknown
}

// Shorter chains do not need the loop, so most code takes the original path.
const LONG_CHAIN = 8

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'

const getChainedNode = (node: Node) => {
  const child =
    node.type === 'MemberExpression'
      ? node.object
      : node.type === 'CallExpression'
        ? node.callee
        : undefined
  return isNode(child) && (child.type === 'MemberExpression' || child.type === 'CallExpression')
    ? child
    : undefined
}

/**
 * Makes the scope analysis of eslint-scope use loops for long chains, because Biome's engine limits
 * recursion. It visits the nodes in the same order.
 *
 * `a.b().c()` skips the handlers of all but the innermost call, so only use this if the one for
 * calls does nothing but look for `eval()` and visit the children.
 */
export const visitChainsInLoops = (prototype: Referencer) => {
  const { visit, visitChildren } = prototype

  prototype.visit = function (node) {
    if (!node) return
    const links: Node[] = []
    let innermost = node
    for (let next = getChainedNode(node); next; next = getChainedNode(next)) {
      links.push(innermost)
      innermost = next
    }
    if (links.length < LONG_CHAIN) {
      const handler = this[node.type]
      // Calling the original method here would need one more call for every level.
      if (typeof handler === 'function') handler.call(this, node)
      else if (node.type) this.visitChildren(node)
      else visit.call(this, node)
      return
    }
    this.visit(innermost)
    for (const link of links.reverse()) {
      if (link.type === 'CallExpression') visitChildren.call(this, { ...link, callee: null })
      else if (link.computed) this.visit(link.property as Node)
    }
  }

  // Nodes without a handler, such as those of `a + b + c`, need no call of their own.
  prototype.visitChildren = function (root) {
    if (!root) return
    const pending = [root]
    for (let node = pending.pop(); node; node = pending.pop()) {
      const keys = this.__childVisitorKeys?.[node.type]
      if (node !== root && this[node.type]) this.visit(node)
      else if (!keys) visitChildren.call(this, node)
      else {
        const children = keys.flatMap((key) => node?.[key]).filter(isNode)
        pending.push(...children.reverse())
      }
    }
  }
}
