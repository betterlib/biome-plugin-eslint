import { createUnavailableError } from './unavailable'

const REPLACEMENT = 0xfffd

/** `TextEncoder` without `encodeInto()`. */
export class Utf8Encoder {
  readonly encoding = 'utf-8'

  encode(text = '') {
    const bytes: number[] = []
    for (const character of String(text)) {
      const code = character.codePointAt(0) as number
      const point = code >= 0xd800 && code <= 0xdfff ? REPLACEMENT : code
      if (point < 0x80) bytes.push(point)
      else if (point < 0x800) bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f))
      else {
        if (point < 0x10000) bytes.push(0xe0 | (point >> 12))
        else bytes.push(0xf0 | (point >> 18), 0x80 | ((point >> 12) & 0x3f))
        bytes.push(0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f))
      }
    }
    return new Uint8Array(bytes)
  }
}

/** Length of the sequence that a byte starts, and the values that its second byte can have. */
const getSequence = (lead: number) => {
  if (lead >= 0xc2 && lead <= 0xdf) return { length: 2, min: 0x80, max: 0xbf }
  if (lead >= 0xe0 && lead <= 0xef) {
    return { length: 3, min: lead === 0xe0 ? 0xa0 : 0x80, max: lead === 0xed ? 0x9f : 0xbf }
  }
  if (lead >= 0xf0 && lead <= 0xf4) {
    return { length: 4, min: lead === 0xf0 ? 0x90 : 0x80, max: lead === 0xf4 ? 0x8f : 0xbf }
  }
  return undefined
}

const decodeUtf8 = (bytes: Uint8Array, onInvalid: () => number) => {
  let text = ''
  for (let index = 0; index < bytes.length; ) {
    const lead = bytes[index++]
    const sequence = getSequence(lead)
    if (!sequence) {
      text += String.fromCodePoint(lead < 0x80 ? lead : onInvalid())
      continue
    }
    const { length, max, min } = sequence
    let point = lead & (0x7f >> length)
    let read = 1
    for (; read < length; read++) {
      const byte = bytes[index]
      const isValid = read === 1 ? byte >= min && byte <= max : byte >= 0x80 && byte <= 0xbf
      if (!isValid) break
      point = (point << 6) | (byte & 0x3f)
      index++
    }
    text += String.fromCodePoint(read === length ? point : onInvalid())
  }
  return text
}

/** `TextDecoder` for UTF-8. It throws for other encodings and for streams. */
export class Utf8Decoder {
  readonly encoding = 'utf-8'
  readonly fatal: boolean
  readonly ignoreBOM: boolean

  constructor(label = 'utf-8', { fatal = false, ignoreBOM = false } = {}) {
    if (!/^\s*utf-?8\s*$/i.test(label)) {
      throw createUnavailableError(`The encoding ${label}`)
    }
    this.fatal = fatal
    this.ignoreBOM = ignoreBOM
  }

  decode(input: ArrayBuffer | ArrayBufferView = new Uint8Array(), { stream = false } = {}) {
    if (stream) throw createUnavailableError('Decoding a stream')
    const bytes = ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input)
    const text = decodeUtf8(bytes, () => {
      if (this.fatal) throw new TypeError('The encoded data was not valid for encoding utf-8')
      return REPLACEMENT
    })
    return this.ignoreBOM ? text : text.replace(/^\ufeff/, '')
  }
}
