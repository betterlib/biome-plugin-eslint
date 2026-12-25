import { expect, it } from 'vitest'
import { Utf8Decoder, Utf8Encoder } from './text-encoding'

const texts = [
  '',
  'abc',
  'é',
  'あ漢',
  '\u{1F600}',
  '\ud800',
  'a\udc00b',
  '\ufeffa',
  '\0\x7f\x80\u07ff\u0800\uffff',
]

it.each(texts)('encodes and decodes %j like Node.js', (text) => {
  const bytes = new TextEncoder().encode(text)

  expect([...new Utf8Encoder().encode(text)]).toEqual([...bytes])
  for (const ignoreBOM of [false, true]) {
    expect(new Utf8Decoder('utf-8', { ignoreBOM }).decode(bytes)).toBe(
      new TextDecoder('utf-8', { ignoreBOM }).decode(bytes),
    )
  }
})

it('replaces invalid bytes like Node.js', () => {
  // These bytes are the limits of what can start or continue a character.
  const limits = [0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1]
  const bytes = [...limits, 0xed, 0xef, 0xf0, 0xf1, 0xf4, 0xf5, 0xff]
  const sequences = bytes.flatMap((a) =>
    bytes.flatMap((b) => bytes.map((c) => new Uint8Array([a, b, c, 0x80, 0x41]))),
  )
  const [actual, expected] = [new Utf8Decoder(), new TextDecoder()]

  expect(sequences.filter((input) => actual.decode(input) !== expected.decode(input))).toEqual([])
})

it('fails for invalid bytes, other encodings and streams', () => {
  const invalid = new Uint8Array([0xff])

  expect(() => new Utf8Decoder('utf-8', { fatal: true }).decode(invalid)).toThrow(TypeError)
  expect(() => new Utf8Decoder('shift_jis')).toThrow('is not available in Biome plugins.')
  expect(() => new Utf8Decoder().decode(invalid, { stream: true })).toThrow('is not available')
})
