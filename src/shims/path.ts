export const sep = '/'

export const extname = (path: string) => /[^/\\](\.[^./\\]*)$/.exec(path)?.[1] ?? ''

export const join = (...parts: string[]) => parts.join(sep)
