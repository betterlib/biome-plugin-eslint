import { expect, it } from 'vitest'
import { removeTypeChecker } from './remove-type-checker'

const createSource = (statements: string, outside: string) => `
  const load = () => {
    // ${'Only large modules are searched. '.repeat(40_000)}
    const __export2 = (target, all) => {
      for (const name in all) Object.defineProperty(target, name, { get: all[name] })
    }
    const ts = {}
    __export2(ts, {
      createProgram: () => createProgram,
      parse: () => parseSource,
      print: () => print,
      visit: () => visit
    })
    function createTypeChecker() { return onlyForTypes() }
    function createProgram() { return createTypeChecker() }
    function onlyForTypes() { return shared() }
    function parseSource() { return shared() }
    function print() { return onlyForPrint() }
    function onlyForPrint() { return 'printed' }
    function visit() { return 'visited' }
    function shared() { return 'shared' }
    ${statements}
    return ts
  }
  const ts = load()
  ${outside}`

const run = (statements: string, outside: string) => {
  const source = createSource(statements, outside)
  const result = removeTypeChecker(source)
  const removed = [...result.matchAll(/function (\w+)\(\) \{ throw/g)].map(([, name]) => name)
  return { removed, value: new Function(result.replace('export default', 'return'))() }
}

const checker = ['createTypeChecker', 'createProgram', 'onlyForTypes']

it('removes the type checker and all functions that nothing uses', () => {
  expect(run('', 'export default ts.parse()')).toEqual({
    removed: [...checker, 'print', 'onlyForPrint', 'visit'],
    value: 'shared',
  })
})

it.each([
  ['a property', 'export default ts.print()'],
  ['an optional property', 'export default ts?.print()'],
  ['a string', "export default ts['print']()"],
  ['a destructured property', 'const { print } = ts; export default print()'],
])('keeps an export that is used as %s', (_, outside) => {
  expect(run('', outside)).toEqual({
    removed: [...checker, 'parseSource', 'visit', 'shared'],
    value: 'printed',
  })
})

it('keeps functions that a statement of the module uses', () => {
  expect(run('ts.result = print() + ts.visit()', 'export default ts.result')).toEqual({
    removed: [...checker, 'parseSource', 'shared'],
    value: 'printedvisited',
  })
})

it('names the removed function in the error', () => {
  expect(() => run('', 'export default ts.createProgram()')).toThrow(
    'createProgram() of TypeScript is not available in Biome.',
  )
  expect(() => run('', "export default ts['pri' + 'nt']()")).toThrow(
    'print() of TypeScript is not available in Biome.',
  )
})

it('does not change a bundle without TypeScript', () => {
  const small = 'function createProgram() {}\nfunction createTypeChecker() {}\n'

  expect(removeTypeChecker('function used() {}')).toBe('function used() {}')
  expect(removeTypeChecker(`function other() { ${small} }`)).toBe(`function other() { ${small} }`)
})
