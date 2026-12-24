// Issue #12, I6, A6, ADR 0004: the determinism oracle.
//
// I6: the same definition, events, clock and ID source give the same result.
// The clock and the ID generator are injected, and no code reads the system
// clock directly. The oracle below states that as a check over any end state,
// so a story run can call it after its own run (MVP.md 11.4).

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { apply, emptyState, type State } from '../../engine/apply.js'
import { type RandomBytes, uuidv7 } from '../../engine/id.js'
import { createOperation } from '../../engine/operation.js'
import { deterministicRun, type Sources, type Step } from '../../engine/run.js'
import { loadSandbox, runRule } from '../../engine/sandbox.js'
import { instanceIn } from '../group-step.js'
import { after } from '../outcomes.js'

/** A fixed Unix-millisecond time. The clock is injected, so this is the only time (I6). */
const NOW = 1_700_000_000_000

/** A deterministic byte source, so that the same run gives the same operation IDs. */
function counterBytes(): RandomBytes {
  let next = 0
  return (length) => {
    const bytes = new Uint8Array(length)
    for (let i = 0; i < length; i += 1) {
      next += 1
      bytes[i] = next % 256
    }
    return bytes
  }
}

/** A fresh pair of injected sources. Two calls give equal values, and share no state. */
function sources(): Sources {
  const random = counterBytes()
  return { clock: () => NOW, ids: () => uuidv7(NOW, random) }
}

/** The sequence that the checks run. The same steps and sources must give the same result. */
const STEPS: readonly Step[] = [
  { type: 'flow.created@1', payload: { name: 'pilot' } },
  { type: 'flow.renamed@1', payload: { name: 'pilot flow' } },
  { type: 'step.added@1', payload: { step: 'chair' } },
]

/** A byte-exact view of a state: the log, and the applied IDs in order. */
function snapshot(state: State): string {
  return JSON.stringify({ applied: [...state.applied], log: state.log })
}

/**
 * The I6 oracle. Re-run the same steps from the same injected clock and ID
 * source, and check that they reproduce the end state byte for byte (I6). It
 * takes any end state, not only a fresh one, so a story run can call it after
 * its own run (MVP.md 11.4).
 */
function assertDeterministic(
  state: State,
  steps: readonly Step[],
  makeSources: () => Sources = sources,
  run: (steps: readonly Step[], sources: Sources) => State = deterministicRun
): void {
  expect(snapshot(run(steps, makeSources()))).toBe(snapshot(state))
}

test('#12 the same steps and injected sources give the same state (I6)', () => {
  const state = deterministicRun(STEPS, sources())
  expect(state.log).toHaveLength(3)
  assertDeterministic(state, STEPS)
})

/**
 * The deliberate violation of the check above: a run that ignores the injected
 * ID source and takes its IDs from a module counter, so a second run differs.
 * The oracle must fail on it, and `test.fails` asserts that failure.
 */
let mutatedId = 0
function runIgnoringSources(steps: readonly Step[]): State {
  let state = emptyState
  for (const step of steps) {
    const operation = createOperation(step.type, step.payload, {
      clock: () => NOW,
      ids: () => {
        mutatedId += 1
        return `mutated-${mutatedId}`
      },
    })
    state = apply(operation, state)
  }
  return state
}

test.fails('#12 the oracle fails when a run ignores its injected source', () => {
  const state = runIgnoringSources(STEPS)
  assertDeterministic(state, STEPS, sources, runIgnoringSources)
})

/** The engine sources, with comments removed so that prose about a call does not count as one. */
function engineCode(): { readonly file: string; readonly code: string }[] {
  const engine = join(import.meta.dirname, '..', '..', 'engine')
  return readdirSync(engine)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({
      file: name,
      code: readFileSync(join(engine, name), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, ''),
    }))
}

/** A direct call to the system clock or a random source. I6 forbids all of them. */
const SYSTEM_SOURCE = /\bDate\.now\b|\bMath\.random\b|\bcrypto\.randomUUID\b/

test('#12 the engine never calls the system clock or a random source (I6)', () => {
  const files = engineCode()
  expect(files.length).toBeGreaterThan(0)
  const offenders = files.filter(({ code }) => SYSTEM_SOURCE.test(code)).map(({ file }) => file)
  expect(offenders).toEqual([])
})

// Issue #296, FM-5, ADR 0008: a TypeScript rule is as deterministic as the
// rest. Its answer, and the point at which a limit stops it, follow from its
// source and its data alone: not from the time, the machine's load or the
// rules that ran before it.

beforeAll(() => loadSandbox())

/** What a rule gives: its answer, or the reason why there is none. */
function outcome(source: string, data: Record<string, number>): string {
  try {
    return String(runRule(source, data, undefined))
  } catch (error) {
    return (error as Error).message
  }
}

const HOSTILE = [
  'for (;;) {}',
  'const a = []; for (;;) a.push("x".repeat(1000) + a.length)',
  'const f = () => f(); return f()',
  'Object.prototype.n = 1; Math.max = () => 0; globalThis.n = 1; return true',
]

test('#296 a rule gives the same answer whatever ran before it (I6)', () => {
  const rules = ['data.n * 3 % 7 > 2', 'Math.max(data.n, 3) === data.n', 'typeof n === "undefined"']
  const alone = rules.map((rule) => outcome(rule, { n: 5 }))
  expect(alone).toEqual(['false', 'true', 'true'])
  for (const hostile of HOSTILE) {
    const first = outcome(hostile, { n: 5 })
    expect(rules.map((rule) => outcome(rule, { n: 5 }))).toEqual(alone)
    expect(outcome(hostile, { n: 5 })).toBe(first)
  }
})

/** The turns of the loop below that fit in the limit. The number is the same on every machine. */
const TURNS = 623_750

test('#296 a limit stops a rule at the same turn, on every machine (I6)', () => {
  const loop = (turns: number): string =>
    outcome('let s = 0; for (let i = 0; i < data.n; i++) s += i; return s >= 0', { n: turns })
  for (const hostile of ['true', ...HOSTILE]) {
    outcome(hostile, { n: 1 })
    expect(loop(TURNS)).toBe('true')
    expect(loop(TURNS + 1)).toBe('the rule ran for too long')
  }
})

test('S18 the same outcome gives the same log and the same instance (I6, WF-2)', () => {
  for (const outcome of ['approve', 'reject', 'escalate', 'revise']) {
    const [first, second] = [after(outcome), after(outcome)]
    expect(second).toEqual(first)
    expect(instanceIn(second)).toEqual(instanceIn(first))
  }
})
