import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build, type Rolldown } from 'vite'
import { beforeAll, expect, test } from 'vitest'
import { loadSandbox, runRule } from '../engine/sandbox.js'

// Issue #296, FM-5, I6, ADR 0008: the browser edition runs the engine in a
// worker of the page, with the bytes of the same WebAssembly. A rule has to give
// there what it gives on the server, up to the turn at which a limit stops it.
// This is the engine in a global scope that has what a worker has and nothing of
// Node; a real browser runs it in tools/preview/prove-page.mjs.

type Sandbox = { readonly loadSandbox: typeof loadSandbox; readonly runRule: typeof runRule }

const path = createRequire(import.meta.url).resolve('@jitl/quickjs-wasmfile-release-sync/wasm')
let browser: Sandbox

beforeAll(async () => {
  await loadSandbox()
  const built = (await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(import.meta.dirname, '..', 'engine', 'sandbox.ts'),
        formats: ['iife'],
        name: 'rules',
      },
    },
  })) as Rolldown.RolldownOutput[]
  const code = built[0]?.output[0]?.code ?? ''
  const scope: Record<string, unknown> = {
    WebAssembly,
    TextDecoder,
    TextEncoder,
    URL,
    console,
    location: { href: 'https://coforms.example.org/worker.js' },
    WorkerGlobalScope: class {},
    importScripts: () => undefined,
  }
  scope.self = scope
  browser = runInContext(`${code};rules`, createContext(scope)) as Sandbox
  await browser.loadSandbox(new Uint8Array(readFileSync(path)))
}, 60_000)

/** What a rule gives: its answer, or the reason why there is none. */
function outcome(run: typeof runRule, source: string, n: number): string {
  try {
    return String(run(source, { n, text: 'é😀' }, { user: 'user:sam', step: 'request' }))
  } catch (error) {
    return (error as Error).message
  }
}

test('#296 I6 a rule gives the same result in a browser as on the server', () => {
  expect(outcome(browser.runRule, 'typeof process', 1)).toContain('type string')
  const rules: readonly (readonly [string, number])[] = [
    ['data.n > 2 && context.user === "user:sam"', 3],
    ['data.text.length === 3', 1],
    ['0.1 + 0.2 === 0.30000000000000004 && Math.sin(data.n) === 0.8414709848078965', 1],
    ['Math.pow(data.n, 0.5) > 1.4142135623730951', 2],
    ['throw new TypeError("no")', 1],
    ['data.n', 1],
    ['/^(a+)+$/.test("a".repeat(40) + "b")', 1],
    ['const a = []; for (;;) a.push(new Array(1000).fill(1))', 1],
    ['const f = () => f(); return f()', 1],
  ]
  const server = rules.map(([source, n]) => outcome(runRule, source, n))
  expect(rules.map(([source, n]) => outcome(browser.runRule, source, n))).toEqual(server)
  expect(server.slice(0, 2)).toEqual(['true', 'true'])
  expect(server.slice(-3)).toEqual([
    'the rule ran for too long',
    'the rule used too much memory',
    'the rule failed: InternalError: stack overflow',
  ])
}, 60_000)

/** The number of turns of a loop that fit in the limit of a rule. */
function lastTurn(run: typeof runRule): number {
  const loop = 'let s = 0; for (let i = 0; i < data.n; i++) s += i; return s >= 0'
  let [fits, stops] = [600_000, 640_000]
  while (stops - fits > 1) {
    const turns = Math.floor((fits + stops) / 2)
    if (outcome(run, loop, turns) === 'true') fits = turns
    else stops = turns
  }
  return fits
}

test('#296 I6 the limit stops a rule at the same turn in a browser as on the server', () => {
  const turns = lastTurn(runRule)
  expect(turns).toBeGreaterThan(600_000)
  expect(lastTurn(browser.runRule)).toBe(turns)
}, 60_000)
