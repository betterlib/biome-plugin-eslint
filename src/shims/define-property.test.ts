import { expect, it } from 'vitest'
import {
  breaksLazyGetters,
  definePropertyKeepingGetters as defineProperty,
} from './define-property'

const createTarget = () => ({
  get lazy() {
    return 'getter'
  },
})

it('replaces a getter with a value that has the same attributes as in Node.js', () => {
  const [actual, expected] = [createTarget(), createTarget()]
  defineProperty(actual, 'lazy', { enumerable: false, value: 1 })
  Object.defineProperty(expected, 'lazy', { enumerable: false, value: 1 })

  expect(actual.lazy).toBe(expected.lazy)
  expect(Object.keys(actual)).toEqual(Object.keys(expected))
  expect(() => Object.assign(actual, { lazy: 2 })).toThrow(TypeError)
  expect(() => Object.assign(expected, { lazy: 2 })).toThrow(TypeError)
})

it('keeps a writable value writable, also for objects that inherit it', () => {
  const target = createTarget()
  defineProperty(target, 'lazy', { value: 1, writable: true })
  const child = Object.create(target)
  child.lazy = 2

  expect([target.lazy, child.lazy, Object.keys(child)]).toEqual([1, 2, ['lazy']])
  Object.assign(target, { lazy: 3 })
  expect(target.lazy).toBe(3)
})

it('defines other properties as usual', () => {
  const target = {}
  defineProperty(target, 'value', { value: 1 })

  expect(Object.getOwnPropertyDescriptor(target, 'value')).toEqual({
    configurable: false,
    enumerable: false,
    value: 1,
    writable: false,
  })
})

it('detects that Node.js needs no workaround', () => {
  expect(breaksLazyGetters()).toBe(false)
})
