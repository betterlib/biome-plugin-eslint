import { expect, it } from 'vitest'
import { structuredClone as clone } from './structured-clone'

class Point {
  x = 1
  get y() {
    return 2
  }
}

const shared = { list: Object.assign(new Array(3), { 0: 1, 2: 3 }) }

it.each([
  ['primitives', [1, 'a', null, undefined, 1n, true, Number.NaN]],
  ['nested and shared objects', { a: shared, b: [shared] }],
  ['a class instance', new Point()],
  ['a key that names the prototype', JSON.parse('{"__proto__": {"a": 1}}')],
  ['a Map and a Set', new Map<unknown, unknown>([[shared, new Set([shared, 'a'])]])],
  ['a Date and a RegExp', [new Date(0), /a+/giu]],
  ['wrapped primitives', [Object('a'), Object(1), Object(false)]],
  ['an error', new TypeError('message', { cause: { a: 1 } })],
  ['binary data', [new Uint16Array([1, 2, 3]).subarray(1), new DataView(new ArrayBuffer(4), 1, 2)]],
])('copies %s like Node.js', (_name, value) => {
  const copy = clone(value)

  expect(copy).toStrictEqual(structuredClone(value))
  expect(copy).not.toBe(value)
})

it('keeps circular and shared references', () => {
  const object: Record<string, unknown> = { a: shared, b: shared }
  object.self = object
  object.map = new Map([['object', object]])

  const copy = clone(object) as typeof object

  expect(copy.self).toBe(copy)
  expect((copy.map as Map<string, unknown>).get('object')).toBe(copy)
  expect(copy.a).toBe(copy.b)
  expect(copy.a).not.toBe(shared)
})

it.each([() => {}, Symbol('a'), { a: () => {} }, new WeakMap()])('rejects %s', (value) => {
  expect(() => clone(value)).toThrow(expect.objectContaining({ name: 'DataCloneError' }))
  expect(() => structuredClone(value)).toThrow(expect.objectContaining({ name: 'DataCloneError' }))
})
