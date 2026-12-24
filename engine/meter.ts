// Issue #296, FM-5, I6, ADR 0008: a fuel counter for a WebAssembly module.
//
// QuickJS can ask its host whether to stop, but only between its own
// instructions. One call such as `text.indexOf(other)` or a search over a
// sparse array of 2^53 entries runs inside native code and never asks. So the
// sandbox counts in the WebAssembly itself: this module adds a counter global,
// takes one from it at every function entry and every loop turn, and traps
// below zero. A bulk copy costs its length. The count depends only on what the
// code does, never on the clock or the machine, so a rule that is over its
// limit is over it everywhere (I6).

/** The export that holds the remaining fuel, a mutable i32 global. */
export const FUEL_EXPORT = 'fuel'

/** The export of the module's first global, which clang uses as its stack pointer. */
export const STACK_EXPORT = 'stack'

/** Bulk copies cost one unit for each 16 bytes. */
const COPY_SHIFT = 4

const [TYPE, IMPORT, FUNCTION, GLOBAL, EXPORT, CODE] = [1, 2, 3, 6, 7, 10]
const I32 = 0x7f

type Reader = { readonly bytes: Uint8Array; at: number }

/**
 * Rewrite a module so that it counts fuel, and lower the pages its one imported
 * memory needs. It throws on an instruction it does not know, so a new build
 * of the engine cannot slip past the counter.
 */
export function meter(wasm: Uint8Array, pages: number): Uint8Array<ArrayBuffer> {
  const sections = sectionsOf(wasm)
  const body = (id: number): Uint8Array => {
    const found = sections.find((section) => section.id === id)
    if (found === undefined) throw new Error(`meter: the module has no section ${id}`)
    return found.body
  }
  const imports = readImports(body(IMPORT), pages)
  const types = count(body(TYPE))
  const functions = count(body(FUNCTION))
  const globals = count(body(GLOBAL))
  const fuel = leb(imports.globals + globals)
  const charge = leb(imports.functions + functions)

  const rewritten = new Map<number, Uint8Array>([
    [IMPORT, imports.body],
    // (i32) -> i32, the type of the charge function.
    [TYPE, append(body(TYPE), [0x60, 1, I32, 1, I32])],
    [FUNCTION, append(body(FUNCTION), leb(types))],
    // It starts full, because the module runs its own start function.
    [GLOBAL, append(body(GLOBAL), [I32, 1, 0x41, 0xff, 0xff, 0xff, 0xff, 0x07, 0x0b])],
    [
      EXPORT,
      append(
        append(body(EXPORT), globalExport(FUEL_EXPORT, fuel)),
        globalExport(STACK_EXPORT, leb(imports.globals))
      ),
    ],
    [CODE, meterCode(body(CODE), fuel, charge)],
  ])
  const out: Uint8Array[] = [wasm.subarray(0, 8)]
  for (const { id, body: original } of sections) {
    const next = rewritten.get(id) ?? original
    out.push(Uint8Array.from([id, ...leb(next.length)]), next)
  }
  return concat(out)
}

function globalExport(name: string, index: readonly number[]): number[] {
  return [name.length, ...new TextEncoder().encode(name), 3, ...index]
}

/** Take `amount` instructions' worth from the fuel, and trap below zero. */
function burn(fuel: readonly number[], amount: readonly number[]): number[] {
  return [
    ...[0x23, ...fuel, ...amount, 0x6b, 0x24, ...fuel],
    ...[0x23, ...fuel, 0x41, 0, 0x48, 0x04, 0x40, 0x00, 0x0b],
  ]
}

function meterCode(
  body: Uint8Array,
  fuel: readonly number[],
  charge: readonly number[]
): Uint8Array {
  const reader: Reader = { bytes: body, at: 0 }
  const total = u32(reader)
  const tick = Uint8Array.from(burn(fuel, [0x41, 1]))
  const call = Uint8Array.from([0x10, ...charge])
  const out: Uint8Array[] = [Uint8Array.from(leb(total + 1))]
  for (let index = 0; index < total; index += 1) {
    const size = u32(reader)
    const code = meterFunction(body.subarray(reader.at, reader.at + size), tick, call)
    reader.at += size
    out.push(Uint8Array.from(leb(code.length)), code)
  }
  // charge(length): burn length / 16, and give the length back to the copy.
  const cost = [0x20, 0, 0x41, COPY_SHIFT, 0x76]
  const chargeCode = [0, ...burn(fuel, cost), 0x20, 0, 0x0b]
  out.push(Uint8Array.from([...leb(chargeCode.length), ...chargeCode]))
  return concat(out)
}

function meterFunction(body: Uint8Array, tick: Uint8Array, call: Uint8Array): Uint8Array {
  const reader: Reader = { bytes: body, at: 0 }
  for (let groups = u32(reader); groups > 0; groups -= 1) {
    u32(reader)
    reader.at += 1
  }
  const out: Uint8Array[] = [body.subarray(0, reader.at), tick]
  let from = reader.at
  const insert = (code: Uint8Array): void => {
    out.push(body.subarray(from, reader.at), code)
    from = reader.at
  }
  while (reader.at < body.length) {
    const opcode = body[reader.at]
    // memory.copy and memory.fill have their length on top of the stack.
    if (opcode === 0xfc && (body[reader.at + 1] === 10 || body[reader.at + 1] === 11)) insert(call)
    skipInstruction(reader)
    if (opcode === 0x03) insert(tick)
  }
  out.push(body.subarray(from))
  return concat(out)
}

/** Move past one instruction and its immediates. */
function skipInstruction(reader: Reader): void {
  const opcode = reader.bytes[reader.at]
  reader.at += 1
  for (let left = immediates(opcode, reader); left > 0; left -= 1) skipLeb(reader)
}

/** How many LEB128 numbers follow an opcode. The floats are skipped here. */
function immediates(opcode: number, reader: Reader): number {
  // br_table and typed select have a vector.
  if (opcode === 0x0e) return u32(reader) + 1
  if (opcode === 0x1c) return u32(reader)
  if (opcode === 0x43 || opcode === 0x44) {
    reader.at += opcode === 0x43 ? 4 : 8
    return 0
  }
  if (opcode === 0xfc) {
    const extended = u32(reader)
    if (extended <= 7) return 0
    if (extended <= 17) return [8, 10, 12, 14].includes(extended) ? 2 : 1
    throw new Error(`meter: unknown instruction 0xfc ${extended}`)
  }
  // call_indirect, return_call_indirect, loads and stores.
  if (opcode === 0x11 || opcode === 0x13 || (opcode >= 0x28 && opcode <= 0x3e)) return 2
  if (ONE_IMMEDIATE.has(opcode)) return 1
  if (isPlain(opcode)) return 0
  throw new Error(`meter: unknown instruction 0x${opcode.toString(16)}`)
}

/** block, loop, if, br, br_if, call, return_call, locals, globals, tables, memory size and grow, integers, references. */
const ONE_IMMEDIATE: ReadonlySet<number> = new Set([
  0x02, 0x03, 0x04, 0x0c, 0x0d, 0x10, 0x12, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x3f, 0x40,
  0x41, 0x42, 0xd0, 0xd2,
])

function isPlain(opcode: number): boolean {
  return (
    [0x00, 0x01, 0x05, 0x0b, 0x0f, 0x1a, 0x1b, 0xd1].includes(opcode) ||
    (opcode >= 0x45 && opcode <= 0xc4)
  )
}

/** Count what is imported, and write the memory's new minimum. */
function readImports(
  body: Uint8Array,
  pages: number
): { readonly functions: number; readonly globals: number; readonly body: Uint8Array } {
  const reader: Reader = { bytes: body, at: 0 }
  let functions = 0
  let globals = 0
  let next = body
  for (let left = u32(reader); left > 0; left -= 1) {
    for (let name = 0; name < 2; name += 1) {
      const length = u32(reader)
      reader.at += length
    }
    const kind = body[reader.at]
    reader.at += 1
    if (kind === 0) {
      functions += 1
      u32(reader)
    } else if (kind === 3) {
      globals += 1
      reader.at += 2
    } else if (kind === 2) {
      const flags = u32(reader)
      const from = reader.at
      u32(reader)
      next = concat([body.subarray(0, from), Uint8Array.from(leb(pages)), body.subarray(reader.at)])
      if ((flags & 1) === 1) u32(reader)
    } else throw new Error(`meter: unknown import kind ${kind}`)
  }
  return { functions, globals, body: next }
}

function sectionsOf(wasm: Uint8Array): { readonly id: number; readonly body: Uint8Array }[] {
  const reader: Reader = { bytes: wasm, at: 8 }
  const sections: { id: number; body: Uint8Array }[] = []
  while (reader.at < wasm.length) {
    const id = wasm[reader.at]
    reader.at += 1
    const size = u32(reader)
    sections.push({ id, body: wasm.subarray(reader.at, reader.at + size) })
    reader.at += size
  }
  return sections
}

function count(vector: Uint8Array): number {
  return u32({ bytes: vector, at: 0 })
}

/** Add one entry to the end of a vector. */
function append(vector: Uint8Array, entry: readonly number[]): Uint8Array {
  const reader: Reader = { bytes: vector, at: 0 }
  const total = u32(reader)
  return concat([
    Uint8Array.from(leb(total + 1)),
    vector.subarray(reader.at),
    Uint8Array.from(entry),
  ])
}

function u32(reader: Reader): number {
  let value = 0
  for (let shift = 0; ; shift += 7) {
    const byte = reader.bytes[reader.at]
    reader.at += 1
    value += (byte & 0x7f) * 2 ** shift
    if (byte < 0x80) return value
  }
}

function skipLeb(reader: Reader): void {
  while (reader.bytes[reader.at] >= 0x80) reader.at += 1
  reader.at += 1
}

function leb(value: number): number[] {
  const bytes: number[] = []
  let left = value
  do {
    bytes.push((left & 0x7f) | (left > 0x7f ? 0x80 : 0))
    left >>>= 7
  } while (left > 0)
  return bytes
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
