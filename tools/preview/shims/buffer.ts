// The part of Node's Buffer that the server, the engine and the client of the
// PDF renderer use: a byte array that reads and writes utf8, hex and base64.

function decode(text: string, encoding: string): Uint8Array {
  if (encoding === 'hex') {
    return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
  }
  if (encoding.startsWith('base64')) {
    const plain = text.replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, '')
    return Uint8Array.from(atob(plain), (char) => char.charCodeAt(0))
  }
  if (encoding === 'latin1' || encoding === 'binary') {
    return Uint8Array.from(text, (char) => char.charCodeAt(0))
  }
  return new TextEncoder().encode(text)
}

export class Buffer extends Uint8Array {
  static from(source: unknown, encoding: unknown = 'utf8'): Buffer {
    const bytes =
      typeof source === 'string'
        ? decode(source, String(encoding))
        : new Uint8Array(source as ArrayLike<number>)
    const buffer = new Buffer(bytes.length)
    buffer.set(bytes)
    return buffer
  }

  static concat(parts: readonly Uint8Array[]): Buffer {
    const buffer = new Buffer(parts.reduce((total, part) => total + part.length, 0))
    let at = 0
    for (const part of parts) {
      buffer.set(part, at)
      at += part.length
    }
    return buffer
  }

  static isBuffer(value: unknown): boolean {
    return value instanceof Buffer
  }

  static byteLength(text: string): number {
    return new TextEncoder().encode(text).length
  }

  override toString(encoding = 'utf8'): string {
    if (encoding === 'hex') {
      return Array.from(this, (byte) => byte.toString(16).padStart(2, '0')).join('')
    }
    if (encoding.startsWith('base64')) {
      const text = btoa(Array.from(this, (byte) => String.fromCharCode(byte)).join(''))
      return encoding === 'base64'
        ? text
        : text.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    }
    return new TextDecoder().decode(this)
  }
}
