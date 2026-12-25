const defineNative = Object.defineProperty

/**
 * `Object.defineProperty()` that replaces a getter with another getter instead of a value.
 *
 * Biome's engine remembers for each place in the code whether it read a getter. If the getter
 * replaces itself with a value, the next read in the same place calls that value as a function.
 *
 * Remove this when the oldest supported Biome has the fix of https://github.com/boa-dev/boa/pull/5601.
 */
export const definePropertyKeepingGetters: typeof Object.defineProperty = (
  target,
  key,
  descriptor,
) => {
  const isValue = 'value' in descriptor
  if (!isValue || !Object.getOwnPropertyDescriptor(target, key)?.get) {
    return defineNative(target, key, descriptor)
  }
  const { value, writable, ...attributes } = descriptor
  return defineNative(target, key, {
    ...attributes,
    get: () => value,
    set: writable
      ? function (this: object, newValue) {
          const isInherited = this !== target
          defineNative(this, key, {
            value: newValue,
            writable: true,
            ...(isInherited && { configurable: true, enumerable: true }),
          })
        }
      : undefined,
  })
}

/** Whether the engine reads a getter that replaced itself incorrectly. */
export const breaksLazyGetters = () => {
  // The engine only fails for values that are objects.
  const value = {}
  const lazy = {
    get value() {
      defineNative(lazy, 'value', { value })
      return value
    },
  }
  try {
    return [1, 2].some(() => lazy.value !== value)
  } catch {
    return true
  }
}
