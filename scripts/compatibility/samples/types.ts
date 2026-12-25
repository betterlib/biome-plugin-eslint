/* 日本語 */ namespace Inner { export const a = 1 }
enum Duplicate { A = 1, B = 1, C = 'c' }
// @ts-ignore
abstract class Example<const T> {
  y: String
  constructor(private readonly x: any) { this.x }
  static create() { return new (class { constructor() {} })() }
  get value(): number { return 1 }
  method(a: string): void
  other() {}
  method(a: number): void
  method() {}
}
const value = <any>1 satisfies number
function overload(a: string): void
function overload(a: number): void
function overload(a: unknown) { var self = this; return a }
interface Empty {}
interface Callable { (): void }
interface Example<T> { readonly z: Array<T>; a?: ReadonlyArray<string>; new (): Example<T> }
type Mapped = { readonly [K in keyof Empty]?: Empty[K] } | `${number}px` | string | string
type Fn = { (a: number, b?): Function; m(): {} }
import fs = require('fs')
import { type Stats } from 'fs'
let optional: string | undefined = undefined, inferred: number = 5
const chained = optional!.length!, nested = (optional as string)?.length!
for (const key in optional) { delete fs[key] }
export const add = (a, b: Stats | null) => { if (a) {} ; return a! + b }
export type { Fn, Callable, Mapped }
export { Inner, Duplicate, Example, value, overload, fs, chained, nested, inferred }
declare module 'x' { export default function (): void }
