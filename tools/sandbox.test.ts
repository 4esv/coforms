import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { beforeAll, expect, test } from 'vitest'
import { FUEL_EXPORT, meter } from '../engine/meter.js'
import { LIMITS, loadSandbox, ruleForm, runRule, SandboxError } from '../engine/sandbox.js'

// Issue #296, FM-5, FM-4, I6, ADR 0008: the sandbox of a TypeScript rule. A
// rule gives true or false over its data, and nothing else: it reaches nothing
// of the process, leaves nothing for the next rule, and stops at a limit that
// counts work and not time.

beforeAll(() => loadSandbox())

const run = (source: string, data: Record<string, never> | object = {}, context?: object) =>
  runRule(source, data as never, context as never)

/** Run a rule that gives no answer, and give the reason. */
function refusal(source: string, data: object = {}): string {
  try {
    run(source, data)
  } catch (error) {
    expect(error).toBeInstanceOf(SandboxError)
    return (error as Error).message
  }
  throw new Error(`the rule gave an answer: ${source}`)
}

test('#296 FM-5 a rule is one expression or a body with a return, over data and context', () => {
  expect(run('data.credits > 2', { credits: 4 })).toBe(true)
  expect(run('data.credits > 2;', { credits: 2 })).toBe(false)
  expect(
    run('const n = data.rows.filter((r) => r.ok).length\nreturn n === 1', {
      rows: [{ ok: true }, {}],
    })
  ).toBe(true)
  expect(
    run(
      'context.user === "user:sam" && context.step === "request"',
      {},
      { user: 'user:sam', step: 'request' }
    )
  ).toBe(true)
  // A line comment at the end does not swallow the wrapper.
  expect(run('data.a === "é😀" // yes', { a: 'é😀' })).toBe(true)
  // The data arrives as JSON, so a key of the prototype is a plain key.
  expect(run('Object.hasOwn(data, "__proto__")', JSON.parse('{"__proto__":{"x":1}}'))).toBe(true)
})

test('#296 FM-4 anything but a boolean is no answer', () => {
  expect(refusal('data.a', { a: 1 })).toMatch('type number; it must return true or false')
  expect(refusal('const a = 1')).toMatch('returned nothing')
  for (const source of ['null', '"true"', 'new Boolean(true)', '({ valueOf() { return true } })']) {
    expect(refusal(source)).toMatch('it must return true or false')
  }
  expect(refusal('throw new TypeError("no")')).toBe('the rule failed: TypeError: no')
  expect(refusal('throw "no"')).toMatch('threw a value of type string')
  expect(refusal('data.a.b > 1')).toMatch('TypeError')
})

test('#296 FM-5 a syntax error names its line and column', () => {
  expect(() => ruleForm('const a = 1\nlet @ = 2')).toThrow('line 2, column 5')
  expect(() => ruleForm('import.meta.url === ""')).toThrow(SandboxError)
  expect(() => ruleForm(`"${'a'.repeat(LIMITS.source)}" === ""`)).toThrow(
    `the limit is ${LIMITS.source}`
  )
})

test('#296 I6 a rule that does not end is stopped, also inside a native call', () => {
  for (const source of [
    'for (;;) {}',
    'try { for (;;) {} } catch { return true } finally { return true }',
    'let a = 3n; for (;;) a = a * a',
    'throw { get message() { for (;;) {} } }',
    '/^(a+)+$/.test("a".repeat(40) + "b")',
    // None of these runs a single instruction of QuickJS while it works.
    'Array.prototype.indexOf.call({ length: 2 ** 53 - 1 }, 1) > 0',
    'new Array(4294967295).includes(1)',
    'new Set(new Array(4294967295)).size > 0',
    'JSON.stringify(new Array(4294967295)).length > 1',
    'const s = "a".repeat(1e6); return (s + s).indexOf(s + "b") > 0',
    'const s = "a".repeat(5e5); let n = 0; for (;;) n += (s + n).length',
  ]) {
    expect(refusal(source), source).toBe('the rule ran for too long')
  }
})

test('#296 FM-5 a rule cannot use more memory or stack than its limit', () => {
  expect(refusal('const a = []; for (;;) a.push(new Array(1000).fill(1))')).toMatch('memory')
  expect(refusal('"a".repeat(1e9).length > 1')).toMatch('memory')
  expect(refusal('const f = () => f(); return f()')).toMatch('stack overflow')
  // The sandbox still answers after each of them.
  expect(run('data.a === 1', { a: 1 })).toBe(true)
})

test('#296 I6 a rule finds no process, no clock, no random source and no way out', () => {
  const names = [
    'process',
    'require',
    'module',
    'fetch',
    'Date',
    'performance',
    'setTimeout',
    'queueMicrotask',
    'Promise',
    'Proxy',
    'WeakRef',
    'crypto',
    'console',
    'WebAssembly',
    'eval',
    'Function',
    'std',
    'os',
    'Intl',
  ]
  for (const name of names) expect(run(`typeof ${name} === "undefined"`), name).toBe(true)
  expect(run('Math.random === undefined')).toBe(true)
  // The constructor chain ends inside QuickJS, whose global scope is as empty.
  const outer = '({}).constructor.constructor("return globalThis")()'
  expect(run(`${outer}.process === undefined && ${outer}.fetch === undefined`)).toBe(true)
  for (const source of [
    'import("node:fs")',
    'import fs from "node:fs"; return true',
    'require("fs") === 1',
  ]) {
    expect(() => run(source), source).toThrow(SandboxError)
  }
})

test('#296 I6 a rule leaves nothing behind', () => {
  const tamper = `Object.prototype.x = 1; Array.prototype.map = 1; JSON.parse = () => [{ a: 9 }]
    globalThis.leak = 1; data.a = 9; Object.freeze(Math); return true`
  const data = { a: 1 }
  expect(run(tamper, data)).toBe(true)
  expect(data).toEqual({ a: 1 })
  expect(run('({}).x === undefined && typeof [].map === "function"')).toBe(true)
  expect(run('typeof leak === "undefined" && data.a === 1 && !Object.isFrozen(Math)', data)).toBe(
    true
  )
})

test('#296 I6 the counter covers the whole module, and refuses one it cannot read', () => {
  const path = createRequire(import.meta.url).resolve('@jitl/quickjs-wasmfile-release-sync/wasm')
  const module = new WebAssembly.Module(meter(readFileSync(path), 160))
  expect(WebAssembly.Module.exports(module).map((entry) => entry.name)).toContain(FUEL_EXPORT)
  // One function with a SIMD instruction, which the counter does not know.
  const simd = [
    0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, 1, 0, 3, 2, 1, 0, 6, 1, 0, 7, 1, 0, 10, 8,
    1, 6, 0, 0xfd, 12, 0, 0x1a, 0x0b,
  ]
  expect(() => meter(Uint8Array.from(simd), 1)).toThrow('unknown instruction 0xfd')
})
