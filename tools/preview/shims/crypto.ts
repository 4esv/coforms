// The part of `node:crypto` that the server and the engine call, for the
// browser edition. The engine hashes a definition in a synchronous function, and
// Web Crypto only hashes asynchronously, so SHA-256 is written out here.

import { Buffer } from './buffer.js'

const K = new Uint32Array(64)
const START = new Uint32Array(8)
{
  // The constants are the fractional parts of the roots of the first primes (FIPS 180-4).
  const fraction = (value: number): number => ((value - Math.floor(value)) * 2 ** 32) | 0
  let found = 0
  for (let candidate = 2; found < 64; candidate += 1) {
    let prime = true
    for (let factor = 2; factor * factor <= candidate; factor += 1) {
      if (candidate % factor === 0) prime = false
    }
    if (!prime) continue
    if (found < 8) START[found] = fraction(Math.sqrt(candidate))
    K[found] = fraction(Math.cbrt(candidate))
    found += 1
  }
}

export function sha256(bytes: Uint8Array): Uint8Array {
  const length = ((bytes.length + 8) >> 6) * 64 + 64
  const block = new Uint8Array(length)
  block.set(bytes)
  block[bytes.length] = 0x80
  const view = new DataView(block.buffer)
  view.setUint32(length - 8, Math.floor(bytes.length / 2 ** 29))
  view.setUint32(length - 4, bytes.length << 3)
  const state = START.slice()
  const w = new Uint32Array(64)
  const turn = (value: number, by: number): number => (value >>> by) | (value << (32 - by))
  for (let offset = 0; offset < length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15]
      const b = w[i - 2]
      const s0 = turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)
      const s1 = turn(b, 17) ^ turn(b, 19) ^ (b >>> 10)
      w[i] = w[i - 16] + s0 + w[i - 7] + s1
    }
    let [a, b, c, d, e, f, g, h] = state
    for (let i = 0; i < 64; i += 1) {
      const s1 = turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const s0 = turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries()) state[i] += value
  }
  const out = new Uint8Array(32)
  const answer = new DataView(out.buffer)
  for (const [i, value] of state.entries()) answer.setUint32(i * 4, value)
  return out
}

export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error(`preview: ${algorithm} is not available`)
  const parts: Uint8Array[] = []
  const hash = {
    update: (data: string | Uint8Array) => {
      parts.push(typeof data === 'string' ? new TextEncoder().encode(data) : data)
      return hash
    },
    digest: (encoding?: string) => {
      const answer = Buffer.from(sha256(Buffer.concat(parts)))
      return encoding === undefined ? answer : answer.toString(encoding)
    },
  }
  return hash
}

export function randomBytes(length: number): Buffer {
  return crypto.getRandomValues(new Buffer(length))
}

export function randomUUID(): string {
  return crypto.randomUUID()
}

export function randomInt(max: number): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] % max
}

export function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean {
  let differs = left.length ^ right.length
  for (const [at, byte] of left.entries()) differs |= byte ^ (right[at] ?? 0)
  return differs === 0
}

/** The page stores no refresh token (ADR 0012) and has no demo key, so none of these runs. */
const noCipher = (): never => {
  throw new Error('preview: the token cipher is not available')
}

export { noCipher as createCipheriv, noCipher as createDecipheriv, noCipher as createHmac }
