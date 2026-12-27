const errorClasses = [EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError]

const uncloneable = (value: unknown) => {
  const error = new Error(`${String(value)} could not be cloned.`)
  error.name = 'DataCloneError'
  return error
}

const copyObject = (value: object) => {
  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof RegExp) return new RegExp(value.source, value.flags)
  if (value instanceof ArrayBuffer) return value.slice(0)
  if (value instanceof Boolean || value instanceof Number || value instanceof String) {
    return Object(value.valueOf())
  }
  if (value instanceof WeakMap || value instanceof WeakSet || value instanceof Promise) {
    throw uncloneable(value)
  }
  return undefined
}

/** `structuredClone()` without the option `transfer`. */
export const structuredClone = (root: unknown) => {
  const copies = new Map<object, object>()
  const remember = <Copy extends object>(value: object, copy: Copy) => {
    copies.set(value, copy)
    return copy
  }
  const clone = (value: unknown): unknown => {
    if (typeof value === 'function' || typeof value === 'symbol') throw uncloneable(value)
    if (typeof value !== 'object' || value === null) return value
    const known = copies.get(value)
    if (known) return known
    if (ArrayBuffer.isView(value)) {
      const buffer = clone(value.buffer)
      const length = 'length' in value ? value.length : value.byteLength
      return remember(
        value,
        Reflect.construct(value.constructor, [buffer, value.byteOffset, length]),
      )
    }
    const copy = copyObject(value)
    if (copy) return remember(value, copy)
    if (value instanceof Map) {
      const map = remember(value, new Map())
      for (const [key, item] of [...value]) map.set(clone(key), clone(item))
      return map
    }
    if (value instanceof Set) {
      const set = remember(value, new Set())
      for (const item of [...value]) set.add(clone(item))
      return set
    }
    if (value instanceof Error) {
      const ErrorClass = errorClasses.find(({ name }) => name === value.name) ?? Error
      const error = remember(value, new ErrorClass(value.message))
      for (const key of ['stack', 'cause'] as const) {
        if (!Object.hasOwn(value, key)) continue
        Object.defineProperty(error, key, {
          configurable: true,
          value: clone(value[key]),
          writable: true,
        })
      }
      return error
    }
    const target = remember(value, Array.isArray(value) ? new Array(value.length) : {})
    for (const [key, item] of Object.entries(value)) {
      // An assignment to `__proto__` would change the prototype.
      Object.defineProperty(target, key, {
        configurable: true,
        enumerable: true,
        value: clone(item),
        writable: true,
      })
    }
    return target
  }
  return clone(root)
}
