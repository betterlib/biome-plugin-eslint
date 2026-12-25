import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { makeLargeFunctionsLazy } from './lazy-functions'
import { lintWithBiome } from './lint-with-biome'
import { writeFiles } from './test-utils'

const run = (source: string): unknown => new Function(`${source}; return test()`)()

const cases: Record<string, string> = {
  'uses variables around it that change later': `
    let count = 1
    function large(step) { count += step; return count }
    const test = () => { count = 10; return [large(1), large(2), count] }`,
  'calls itself and can be replaced': `
    function large(n) { if (n > 2) return n; large = () => 'replaced'; return large(n) }
    const test = () => { return [large(3), large(1), large(3)] }`,
  'receives this and arguments': `
    function large() { return [this.name, arguments.length, ...arguments] }
    const test = () => { return large.call({ name: 'a' }, 1, 2) }`,
  'keeps its name and number of parameters': `
    function large(a, { b }, c = 1, ...d) { return [a, b, c, d] }
    const describe = ({ name, length }) => [name, length]
    const test = () => { return [describe(large), large(1, { b: 2 }), large(1, {}, 3, 4, 5)] }`,
  'belongs to one call of the function around it': `
    const create = (value) => { return large; function large() { return value } }
    const test = () => { const a = create(1); const b = create(2); return [a(), b(), a()] }`,
  'belongs to one run of a loop': `
    const test = () => {
      const all = []
      for (const value of [1, 2]) { function large() { return value }; all.push(large) }
      return all.map((large) => large())
    }`,
  'is a constructor or has properties': `
    function Large(value) { this.value = value }
    Large.prototype.get = function () { return this.value }
    function $large() { return $large.cache ??= new Large(3).get() }
    const test = () => { return [new Large(1).get(), $large(), $large.cache, {} instanceof Large] }`,
  'uses new.target': `
    function Large() { this.isNew = new.target === Large }
    const test = () => { return new Large().isNew }`,
  'contains quotes, line breaks and other functions': `
    function large(a) {
      function inner() { return '"\\\\\\n\\u2028' + \`\${a}
        \` }
      return inner() + /"\\//.source
    }
    const test = () => { return large('\\'') }`,
  'uses variables around a method': `
    const wrap = (outer) => ({
      create(context) { return large; function large(key) { return outer.names[key] + context.value } },
    })
    const test = () => { return wrap({ names: { a: 'A' } }).create({ value: 1 })('a') }`,
  'uses variables around a setter': `
    const wrap = (outer) => {
      let result
      const object = { set value(input) { result = large(); function large() { return [outer, input] } } }
      object.value = 2
      return result
    }
    const test = () => { return wrap(1) }`,
  'uses variables around a getter': `
    const wrap = (outer, other) => ({ get value() { return large(); function large() { return [outer, other] } } })
    const test = () => { return wrap(1, 2).value }`,
  'uses variables around a class': `
    const wrap = (outer, other) => {
      let field = 0
      return class {
        #secret(input) { return large(); function large() { return [outer, input, ++field] } }
        static create(input) { return large(); function large() { return [other, input, ++field] } }
        run(input) { return [...this.#secret(input), this.nested(input)()] }
        nested(input) { return () => large(); function large() { return [outer, other, input] } }
      }
    }
    const test = () => { const Class = wrap(1, 2); return [new Class().run(3), Class.create(4)] }`,
  'uses variables named like the new parameters': `
    const $0 = 'outer'
    function large(a) { return [$0, a] }
    const test = () => { return large(1) }`,
  'has properties named like keywords': `
    const object = { delete: 1, let: 2, static: 3 }
    function large() { return { ...object, delete: 4, let: 5, static: 6, await: object?.delete } }
    const test = () => { return large() }`,
  'is a generator or async': `
    function* large() { yield 1; yield 2 }
    async function other() {}
    const test = () => { return [[...large()], other() instanceof Promise] }`,
}

it.each(Object.entries(cases))('keeps the behavior of a function that %s', (_, source) => {
  // The tested functions are never inside another function declaration, which would hide them.
  const lazy = makeLargeFunctionsLazy(source, 0)

  expect(run(lazy)).toEqual(run(source))
})

// Other than Node.js, Biome's engine can hide outer variables from `eval()`.
it('keeps the behavior of all these functions inside Biome', async () => {
  const root = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  const toCalls = (sources: string[]) =>
    sources.map((source) => `(() => { ${source}; return test() })()`).join(', ')
  const sources = Object.values(cases)
  const lazySources = sources.map((source) => makeLargeFunctionsLazy(source, 0))
  try {
    await writeFiles(root, {
      'biome.json': JSON.stringify({ root: true, plugins: ['./plugin.js'] }),
      'plugin.js': `import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
        const results = [[${toCalls(sources)}], [${toCalls(lazySources)}]]
        export const test = defineRule({
          query: ast('JS_MODULE'),
          run: (root) => registerDiagnostic(root, 'error', JSON.stringify(results)),
        })`,
      'src/a.js': 'export default 1\n',
    })

    const [{ message }] = await lintWithBiome(root)
    const [expected, actual] = JSON.parse(message)

    expect(expected).toHaveLength(sources.length)
    expect(actual).toEqual(expected)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('only changes functions of the minimum length', () => {
  const small = 'function small() { return 1 }'
  const large = `function large(a, b) { return "${'x'.repeat(100)}" }`

  expect(makeLargeFunctionsLazy(small, 100)).toBe(small)
  expect(makeLargeFunctionsLazy(`${small}\n${large}\nlarge()`, 100)).toBe(
    `${small}\nvar large$lazy; function large($0, $1) { return (large$lazy ??= ({ load() { return eval(${JSON.stringify(`(function${large.slice('function large'.length)})`)}) } }).load()).apply(this, arguments); () => [] }\nlarge()`,
  )
})
