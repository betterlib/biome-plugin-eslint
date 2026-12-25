import { b, a } from './b.js'
import './side-effect.js'
import zeta, { default as alpha } from 'zeta'
import lodash from 'lodash'
export { d, c } from './c.js'

/**
 * Adds numbers
 * @param {number} first the first
 * @param {String} wrong
 * @param {Object.<string, number>} [options={}] - Options
 * @returns {void} nothing
 * @throws
 * @exmaple add(1)
 */
export async function add(first, second, options) {
  if (first == null) throw new Error()
  const values = new Array(3)
  for (let i = 0; i < values.length; i++) { console.log(values[i]) }
  var self = this, unused = undefined
  return await Promise.all([first, second].map(async function (x) { return x + self }))
}

/** @type {function(string): Array} */
export const patterns = [
  /[0-9]+[a-zA-Z_]*(a+)+$/, /(?:a|a)b{1,1}/i, /[^]|\/|[\s\S]/g, /(?<year>\d{4})-(\d\d)/, /^(?=a)*x?y{0,}$/m,
  /[aab][\w\d]/u, /\u{1F600}[👍👨‍👩‍👧]/u, new RegExp('\\d+' + a), RegExp('[a-z]', 'gi'), /a{2}|aa|\x41\cA/, /[,;.]+[!?]*/v,
]

export const promise = new Promise((ok, fail) => { setTimeout(() => ok(1), 100); fail('no') })
promise.then((value) => { b(value) }).then(null, () => {})
promise.catch(() => { throw 'text' }).finally(() => { return 1 })
function read(path, callback) { promise.then(() => callback(null, path)).catch(callback) }

export const object = { zebra: 1, apple: 2, 'quoted': 3, nested: { b, a }, method: function () { return arguments.length } }
switch (object.zebra) { case 1: read(''); case 2: { break } default: }
label: while (true) { if (object.apple) { break label } else { if (a) { continue } } }

const e = (event) => event.keyCode === 13 ? true : false
const text = 'a' + e + "b" + `c`, hex = 0xABcd, big = 1000000
document.querySelector('#id').innerHTML = text; window.addEventListener('message', () => {})
if ([1, 2].indexOf(hex) !== -1 && !!text.match(/a/) === true) eval(text)
const password = 'hunter2', url = 'http://192.168.0.1/' + password
try { JSON.parse(url) } catch (err) { }
[...Array.from(new Set([3, 1, 2]))].sort().reverse().forEach(x => { delete object[x], big })
export default class { constructor() { this.a = 1; return } static only() {} get value() { return this.a } }
let [first, , third] = text.split(''), { length } = third
if (first) { length = 1 } else { length = 1 }
module.exports = { alpha, zeta, lodash, length }
