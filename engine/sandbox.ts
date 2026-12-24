// Issue #296, FM-5, FM-4, I6, ADR 0008: the sandbox that runs a TypeScript rule.
//
// A `ts` node of the rule tree holds a function body or one expression over
// `(data, context)` that gives a boolean. It runs in QuickJS compiled to
// WebAssembly, in a memory of its own, so it reaches nothing of the process:
// no module, no network, no file, no timer.
//
// Every evaluation is a pure function of the source and the data (I6):
// - The memory is put back to one snapshot before each run, so nothing a rule
//   left behind reaches the next one.
// - There is no clock and no random source: `Date` and `random` are gone.
//   While a rule runs, a call out of the WebAssembly to its host is refused.
// - Time is counted in fuel (meter.ts), not in milliseconds.
//
// The WebAssembly loads asynchronously, once, at the start of a process
// (`loadSandbox`). After that an evaluation is synchronous, so the engine is.

import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSSyncVariant,
} from 'quickjs-emscripten-core'
import type { JsonValue } from './definition.js'
import { FUEL_EXPORT, meter, STACK_EXPORT } from './meter.js'

/** The limits of one evaluation (FM-5). They are part of the format: raising one is compatible, lowering one is not. */
export const LIMITS = {
  /** The length of a rule's source, in UTF-16 units. */
  source: 16_384,
  /** Function calls and loop turns of the WebAssembly, for compiling, reading the data and running. */
  fuel: 20_000_000,
  /** The memory of QuickJS, in bytes. */
  memory: 4 * 1024 * 1024,
  /** The stack of QuickJS, in bytes. */
  stack: 128 * 1024,
} as const

/** 10 MiB: the module's own data and stack take 5.1 of it, and the rule has the rest. */
const PAGES = 160
/** The stack that the module was built with. Its own data lies below it, its heap above. */
const BUILT_STACK = 5 * 1024 * 1024
/** The stack is wiped this far down; no run gets deeper than its limit. */
const WIPED_STACK = 512 * 1024
/** The size of the allocation that shows where the allocator keeps its end. */
const PROBE = 1024 * 1024

/** What a rule finds in its global scope. Every other name is deleted. */
const GLOBALS = `Object Array String Number Boolean Symbol BigInt Math JSON RegExp Map Set
  Error TypeError RangeError SyntaxError ReferenceError EvalError URIError
  NaN Infinity undefined globalThis isNaN isFinite parseInt parseFloat
  encodeURIComponent decodeURIComponent encodeURI decodeURI`.split(/\s+/)

const HARDEN = `Reflect.deleteProperty(Math, 'random')
for (const name of Object.getOwnPropertyNames(globalThis)) {
  if (!${JSON.stringify(GLOBALS)}.includes(name)) delete globalThis[name]
}`

/** A rule that did not give an answer: a syntax error, a throw, a wrong result or a limit. */
export class SandboxError extends Error {
  override readonly name = 'SandboxError'
}

type Sandbox = {
  /** Put the memory back, and run one piece of work inside the limits. */
  readonly run: <T>(work: (vm: QuickJSContext, parseJson: QuickJSHandle) => T) => T
}

let sandbox: Sandbox | undefined
let loading: Promise<void> | undefined

/**
 * Load the sandbox, once per process. Node finds the WebAssembly in the
 * installed package; another host gives its bytes.
 */
export function loadSandbox(wasm?: Uint8Array): Promise<void> {
  loading ??= createSandbox(wasm ?? installedWasm()).then(
    (loaded) => {
      sandbox = loaded
    },
    (error) => {
      loading = undefined
      throw error
    }
  )
  return loading
}

/**
 * Check the source of a rule and say how it reads: as one expression, or as a
 * function body with its own `return`. Anything else is a syntax error, with
 * its line and column.
 */
export function ruleForm(source: string): 'expression' | 'body' {
  const known = forms.get(source)
  if (known !== undefined) return known
  if (source.length > LIMITS.source) {
    throw new SandboxError(
      `the source has ${source.length} characters, and the limit is ${LIMITS.source}`
    )
  }
  const failed = compileFailure(source, 'expression')
  const form = failed === undefined ? 'expression' : 'body'
  if (failed !== undefined) {
    const second = compileFailure(source, 'body')
    if (second !== undefined) throw new SandboxError(furthest(failed, second))
  }
  if (forms.size >= MAX_FORMS) forms.clear()
  forms.set(source, form)
  return form
}

/** The form of each source seen. It holds no result, so it cannot change one. */
const forms = new Map<string, 'expression' | 'body'>()
const MAX_FORMS = 1000

/** Run a rule in JavaScript over the data. It gives a boolean or throws (FM-4). */
export function runRule(
  source: string,
  data: Readonly<Record<string, JsonValue>>,
  context: JsonValue | undefined
): boolean {
  const code = wrap(source, ruleForm(source))
  const input = JSON.stringify([data, context ?? null])
  return inSandbox((vm, parseJson) => {
    const rule = take(vm, vm.evalCode(code, FILE))
    const values = take(vm, vm.callFunction(parseJson, vm.undefined, vm.newString(input)))
    const result = take(
      vm,
      vm.callFunction(rule, vm.undefined, vm.getProp(values, 0), vm.getProp(values, 1))
    )
    const type = vm.typeof(result)
    if (type !== 'boolean') {
      throw new SandboxError(
        type === 'undefined'
          ? 'the rule returned nothing; it must return true or false'
          : `the rule returned a value of type ${type}; it must return true or false`
      )
    }
    return vm.dump(result) === true
  })
}

const FILE = 'rule'

/** The source on lines of its own, so that a position in it is one line further down. */
export function wrap(source: string, form: 'expression' | 'body'): string {
  return form === 'expression'
    ? `(function (data, context) { 'use strict'; return (\n${source.replace(/[;\s]+$/, '')}\n)})`
    : `(function (data, context) { 'use strict';\n${source}\n})`
}

type Failure = { readonly message: string; readonly line: number; readonly column: number }

function compileFailure(source: string, form: 'expression' | 'body'): Failure | undefined {
  return inSandbox((vm) => {
    const result = vm.evalCode(wrap(source, form), FILE)
    if (result.error === undefined) return undefined
    const { message, stack } = thrown(vm, result.error)
    const at = /rule:(\d+)(?::(\d+))?/.exec(stack)
    return { message, line: Number(at?.[1] ?? 2) - 1, column: Number(at?.[2] ?? 1) }
  })
}

/** Of two ways to read a source, the one that got further is the one the author meant. */
export function furthest(first: Failure, second: Failure): string {
  const later =
    first.line > second.line || (first.line === second.line && first.column > second.column)
      ? first
      : second
  return `line ${later.line}, column ${later.column}: ${later.message}`
}

/** The value of a result, or the rule's own error as ours. */
function take(vm: QuickJSContext, result: ReturnType<QuickJSContext['evalCode']>): QuickJSHandle {
  if (result.error !== undefined) {
    throw new SandboxError(`the rule failed: ${thrown(vm, result.error).message}`)
  }
  return result.value
}

/** What a rule threw, as short text. A rule may throw anything. */
function thrown(
  vm: QuickJSContext,
  error: QuickJSHandle
): { readonly message: string; readonly stack: string } {
  const text = (key: string): string => {
    const value = vm.getProp(error, key)
    return vm.typeof(value) === 'string' ? vm.getString(value) : ''
  }
  if (vm.typeof(error) !== 'object') {
    return { message: `it threw a value of type ${vm.typeof(error)}`, stack: '' }
  }
  const message = [text('name'), text('message')].filter((part) => part !== '').join(': ')
  return { message: message.slice(0, 200) || 'it threw an object', stack: text('stack') }
}

function inSandbox<T>(work: (vm: QuickJSContext, parseJson: QuickJSHandle) => T): T {
  if (sandbox === undefined) {
    throw new Error('the rule sandbox is not loaded: await loadSandbox() when the process starts')
  }
  return sandbox.run(work)
}

async function createSandbox(wasm: Uint8Array): Promise<Sandbox> {
  const module = await WebAssembly.compile(meter(wasm, PAGES))
  // The memory cannot grow, so its size is the last word on what a rule can use.
  const memory = new WebAssembly.Memory({ initial: PAGES, maximum: PAGES })
  let sealed = false
  let exports: WebAssembly.Exports | undefined
  let refuse: (reason: unknown) => void = () => {}
  const refused = new Promise<never>((_, reject) => {
    refuse = reject
  })
  const instantiateWasm = (
    imports: WebAssembly.Imports,
    done: (instance: WebAssembly.Instance) => void
  ): void => {
    WebAssembly.instantiate(
      module,
      guarded(imports, () => sealed)
    ).then((instance) => {
      exports = instance.exports
      done(instance)
    }, refuse)
  }
  // SAFETY: the package types its default export as CommonJS; Node and a
  // bundler load the ES module, whose default is the variant.
  const variant = releaseSync as unknown as QuickJSSyncVariant
  // The package does not type this hook of Emscripten, and passes it on.
  const emscriptenModule = { instantiateWasm } as object
  const loaded = newQuickJSWASMModuleFromVariant(
    newVariant(variant, { wasmMemory: memory, emscriptenModule })
  )
  const quickjs = await Promise.race([loaded, refused])
  const fuel = globalOf(exports, FUEL_EXPORT)
  const stack = globalOf(exports, STACK_EXPORT)
  fuel.value = LIMITS.fuel

  const runtime = quickjs.newRuntime({
    memoryLimitBytes: LIMITS.memory,
    maxStackSizeBytes: LIMITS.stack,
  })
  const vm = runtime.newContext({
    intrinsics: { BaseObjects: true, Eval: true, JSON: true, RegExp: true, MapSet: true },
  })
  vm.unwrapResult(vm.evalCode(HARDEN)).dispose()
  const parseJson = vm.unwrapResult(vm.evalCode('JSON.parse'))
  // Create the handles that a run borrows before the snapshot.
  void [vm.undefined, vm.global]

  const heap = new Uint8Array(memory.buffer)
  const base: number = stack.value
  const dataEnd = base - BUILT_STACK
  const stackEnd = base - WIPED_STACK
  if (dataEnd <= 0 || heap.subarray(dataEnd, stackEnd).some((byte) => byte !== 0)) {
    throw new Error('sandbox: the memory of the module is not laid out as expected')
  }
  const used = heap.findLastIndex((byte) => byte !== 0) + 1
  const savedData = heap.slice(0, dataEnd)
  const savedHeap = heap.slice(base, used)
  const restore = (top: number): void => {
    heap.fill(0, base, top)
    heap.fill(0, stackEnd, base)
    heap.set(savedData)
    heap.set(savedHeap, base)
    stack.value = base
    fuel.value = LIMITS.fuel
  }
  // Wiping all of the free memory would take most of the time of a small rule.
  // The allocator keeps the end of its heap in the module's data: the words
  // that move up when a big allocation is made. Nothing above was handed out.
  const words = new Uint32Array(memory.buffer, 0, dataEnd / 4)
  const before = words.slice()
  vm.newString('x'.repeat(PROBE))
  const ends = [...words.keys()].filter(
    (index) => words[index] <= heap.length && words[index] >= before[index] + PROBE
  )
  if (!ends.some((index) => words[index] > base + PROBE)) {
    throw new Error('sandbox: the heap of the module is not laid out as expected')
  }
  restore(heap.length)
  sealed = true

  return {
    run: (work) => {
      restore(Math.max(used, ...ends.map((index) => words[index])))
      try {
        return work(vm, parseJson)
      } catch (error) {
        if (error instanceof SandboxError) throw error
        if (fuel.value < 0) throw new SandboxError('the rule ran for too long')
        throw new SandboxError('the rule used too much memory')
      }
    },
  }
}

function globalOf(exports: WebAssembly.Exports | undefined, name: string): WebAssembly.Global {
  const found = exports?.[name]
  if (!(found instanceof WebAssembly.Global)) throw new Error(`sandbox: the module has no ${name}`)
  return found
}

/** The functions the module may call in its host. Once sealed, a call ends the run. */
function guarded(imports: WebAssembly.Imports, sealed: () => boolean): WebAssembly.Imports {
  const guard = (value: WebAssembly.ImportValue): WebAssembly.ImportValue =>
    typeof value !== 'function'
      ? value
      : (...args: unknown[]) => {
          if (sealed()) throw new Error('sandbox: a rule cannot call its host')
          return value(...args)
        }
  return Object.fromEntries(
    Object.entries(imports).map(([name, functions]) => [
      name,
      Object.fromEntries(Object.entries(functions).map(([key, value]) => [key, guard(value)])),
    ])
  )
}

/** The WebAssembly of the installed package, on Node. */
function installedWasm(): Uint8Array {
  const builtin = globalThis.process?.getBuiltinModule
  if (builtin === undefined) {
    throw new Error('sandbox: this host has no installed packages; give loadSandbox() the bytes')
  }
  const require = builtin('node:module').createRequire(import.meta.url)
  return builtin('node:fs').readFileSync(
    require.resolve('@jitl/quickjs-wasmfile-release-sync/wasm')
  )
}
