import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { beforeAll, expect, test } from 'vitest'
import { claim, complete } from '../engine/action.js'
import { compileRules, MAX_FIELDS, MAX_STEPS, MAX_TS_RULES } from '../engine/compile.js'
import { evaluate, RuleFailed, tsNodeText } from '../engine/condition.js'
import { type FlowDefinition, type JsonValue, parse, serialize } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import type { Instance } from '../engine/instance.js'
import { evaluateRules } from '../engine/rules.js'
import { loadSandbox } from '../engine/sandbox.js'

// Issue #296, FM-5, FM-2, FM-4, WF-1, I6, I9, ADR 0008: a TypeScript rule as a
// node of the rule tree, from the pushed file to the decision.

beforeAll(() => loadSandbox())

const SAM = 'user:sam'
const deps = { clock: () => 0, ids: () => 'op' }

function flow(skipWhen: JsonValue, when: JsonValue = false): FlowDefinition {
  return parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [
            { key: 'credits', control: 'number' },
            { key: 'reason', control: 'text' },
          ],
          editable: ['credits', 'reason'],
          outcomes: ['submit'],
          rules: [{ when, effect: 'require', targets: ['reason'] }],
        },
        { key: 'chair', targets: [{ user: 'user:lin' }], skipWhen },
        { key: 'registrar', targets: [{ user: 'user:lee' }] },
      ],
    })
  )
}

const pushed = (definition: FlowDefinition): FlowDefinition =>
  push(createFlow('overload'), definition, deps, SAM).flow.draft as FlowDefinition

test('#296 FM-5 a push erases the types beside the source, and the file round-trips (I9)', () => {
  const ts = 'const n: number = data.credits as number\nreturn n <= 2'
  const draft = pushed(flow({ ts, label: 'Small overload' }))
  const node = draft.steps[1].skipWhen as { ts: string; js: string }
  expect(node).toEqual({
    ts,
    js: 'const n         = data.credits          \nreturn n <= 2',
    label: 'Small overload',
  })
  expect(serialize(parse(serialize(draft)))).toBe(serialize(draft))
  // The published version freezes what runs, and pushing it again changes nothing.
  expect(pushed(draft)).toEqual(draft)
  const version = publish({ slug: 'overload', versions: [], draft }, deps, SAM).flow.versions[0]
  expect(version.definition.steps[1].skipWhen).toEqual(node)
  // Without types there is nothing to store, and a flow without a rule in TypeScript stays itself.
  expect(pushed(flow({ ts: 'data.credits <= 2' })).steps[1].skipWhen).toEqual({
    ts: 'data.credits <= 2',
  })
  const plain = flow({ '<=': [{ var: 'credits' }, 2] })
  expect(compileRules(plain)).toBe(plain)
})

test('#296 I6 the JavaScript is made from the source, whatever the file says', () => {
  const forged = { ts: 'data.credits <= 2', js: 'true' }
  expect(pushed(flow(forged)).steps[1].skipWhen).toEqual({ ts: 'data.credits <= 2' })
  // `a<b>(c)` is a call with a type argument in TypeScript, and two comparisons in JavaScript.
  const node = pushed(flow({ ts: 'data.f<string>(data.c) === undefined' })).steps[1].skipWhen
  expect((node as { js: string }).js).toBe('data.f        (data.c) === undefined')
})

test('#296 FM-5 a push refuses a rule that does not parse, and names the rule and the place', () => {
  const push = (skip: JsonValue, when?: JsonValue) => () => pushed(flow(skip, when))
  expect(push({ ts: 'const a = 1\nconst b = ;\nreturn true' })).toThrow(
    /^the skip condition of step chair: line 2, column 11: /
  )
  expect(push(false, { and: [true, { ts: 'data.credits >' }] })).toThrow(
    /^rule 1 of step request \(require reason\): line \d/
  )
  expect(push({ ts: 'enum A { B }\nreturn true' })).toThrow(/line 1, column 1: .*enum/)
  expect(push({ ts: 'true', extra: 'x' })).toThrow('a ts node takes ts')
  expect(push({ ts: 1 })).toThrow('a ts node takes ts')
  expect(push({ ts: 'true', label: ' ' })).toThrow('a label has')
  expect(push({ ts: ' ' })).toThrow('the source is empty')
  expect(push({ ts: 'const big = data.credits > 2' })).toThrow('needs a return')
})

test('#296 FM-5 a host without an eraser runs JavaScript and refuses types', () => {
  const plain = flow({ ts: 'data.credits <= 2' })
  expect(compileRules(plain, null).steps[1].skipWhen).toEqual({ ts: 'data.credits <= 2' })
  expect(() => compileRules(flow({ ts: 'data.credits as number <= 2' }), null)).toThrow('line 1')
})

test('#296 WF-1 FM-2 a rule stands wherever a condition does', () => {
  const small = { ts: 'data.credits <= 2' }
  for (const [tree, credits, expected] of [
    [small, 2, true],
    [small, 3, false],
    [{ not: small }, 3, true],
    [{ and: [small, { '>': [{ var: 'credits' }, 0] }] }, 0, false],
    [{ or: [{ '==': [{ var: 'credits' }, 9] }, small] }, 9, true],
  ] as const) {
    expect(evaluate(tree as JsonValue, { credits })).toBe(expected)
  }
  const step = flow(false, { ts: 'context.user === "user:sam" && !("context" in data)' }).steps[0]
  expect(evaluateRules(step, {}, SAM).fields.reason.required).toBe(true)
  expect(evaluateRules(step, {}, 'user:lin').fields.reason.required).toBe(false)
})

/** Sam claims the first step of a flow and completes it with some values. */
function submit(definition: FlowDefinition, values: Record<string, JsonValue>) {
  const instance: Instance = {
    instanceId: 'i-1',
    definitionVersion: 'v',
    assignees: [{ step: 'request', target: { starter: 'starter' }, members: [SAM] }],
    connectorCalls: [],
    currentStep: 'request',
    version: 0,
  }
  const claimed = claim(instance, SAM, 0, deps).instance
  const context = { flow: 'overload', definition }
  return complete(claimed, SAM, 'submit', values, claimed.version ?? 0, context, deps)
}

test('#296 FM-4 a rule that gives no answer refuses the submission and is named', () => {
  const hostile = submit(flow({ ts: 'for (;;) {}\nreturn true', label: 'Forever' }), { credits: 1 })
  expect(hostile.accepted).toBe(false)
  expect(hostile.reason).toBe(
    'the skip condition of step chair: "Forever": the rule ran for too long'
  )
  const wrong = submit(flow(false, { ts: 'data.credits' }), { credits: 1 })
  expect(wrong.accepted).toBe(false)
  expect(wrong.reason).toMatch('rule 1 of step request (require reason): the rule returned a value')
  const good = submit(flow({ ts: 'data.credits <= 2' }), { credits: 1 })
  expect(good.reason).toBeUndefined()
  expect(good.instance.currentStep).toBe('registrar')
  expect(submit(flow({ ts: 'data.credits <= 2' }), { credits: 3 }).instance.currentStep).toBe(
    'chair'
  )
  expect(() => evaluateRules(flow(false, { var: 'absent' }).steps[0], {}, SAM)).toThrow(RuleFailed)
})

/** A small deterministic generator, so a failure repeats (I6). */
function randomOf(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return (state >>> 8) % below
  }
}

/** One tree as JSON Logic and as the same rule in TypeScript. */
function pair(random: (below: number) => number, depth: number): { tree: JsonValue; ts: string } {
  if (depth === 0 || random(3) === 0) {
    const field = ['a', 'b', 'c'][random(3)]
    const operator = ['<', '<=', '>', '>=', '===', '!=='][random(6)]
    const value = random(5)
    return {
      tree: { [operator]: [{ var: field }, value] },
      ts: `(data.${field} as number) ${operator} ${value}`,
    }
  }
  const left = pair(random, depth - 1)
  if (random(4) === 0) return { tree: { '!': [left.tree] }, ts: `!(${left.ts})` }
  const right = pair(random, depth - 1)
  const [word, sign] = random(2) === 0 ? ['and', '&&'] : ['or', '||']
  return { tree: { [word]: [left.tree, right.tree] }, ts: `(${left.ts}) ${sign} (${right.ts})` }
}

test('#296 I6 a JSON Logic tree and the same rule in TypeScript agree', () => {
  const random = randomOf(296)
  for (let round = 0; round < 200; round += 1) {
    const { tree, ts } = pair(random, 3)
    const node = compileRules(flow({ ts })).steps[1].skipWhen as JsonValue
    const data = { a: random(5), b: random(5), c: random(5) }
    expect(evaluate(node, data), `${ts} over ${JSON.stringify(data)}`).toBe(evaluate(tree, data))
  }
})

test('#296 FM-5 the operators that the condition builder writes all run', () => {
  const data = { advisor: 'lin', note: 'a late add' }
  expect(evaluate({ in: [{ var: 'advisor' }, ['okafor', 'lin']] }, data)).toBe(true)
  expect(evaluate({ in: [{ var: 'advisor' }, ['okafor']] }, data)).toBe(false)
  expect(evaluate({ in: ['late', { var: 'note' }] }, data)).toBe(true)
  expect(evaluate({ '!': [{ '==': [{ var: 'advisor' }, 'lin'] }] }, data)).toBe(false)
  expect(() => evaluate({ in: [{ var: 'advisor' }, 3] }, data)).toThrow('in takes a list')
})

test('#296 VT-2 a rule reads as its label or its first line', () => {
  expect(tsNodeText({ ts: 'data.a > 1', label: 'Large' })).toBe('Large')
  expect(tsNodeText({ ts: '\n  data.a > 1' })).toBe('data.a > 1')
  expect(tsNodeText({ ts: 'const a = 1\nreturn true' })).toBe('const a = 1 ...')
})

test('#296 FM-5 schemas/flow/v2.json describes the node', () => {
  const path = join(import.meta.dirname, '..', 'schemas', 'flow', 'v2.json')
  const valid = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(path, 'utf8')))
  const document = (skipWhen: JsonValue): unknown => JSON.parse(serialize(flow(skipWhen)))
  expect(valid(document({ ts: 'data.a', js: 'data.a', label: 'A' })), 'a rule').toBe(true)
  expect(valid(document({ '<=': [{ var: 'credits' }, 2] })), 'JSON Logic').toBe(true)
  expect(valid(document({ ts: 'data.a', other: 1 })), 'an unknown key').toBe(false)
  expect(valid(document({ ts: 1 })), 'a source that is no text').toBe(false)
})

test('#296 FM-5 a definition holds a bounded number of TypeScript rules, over all its steps', () => {
  const many = (count: number): JsonValue => ({
    or: Array.from({ length: count }, (_, index) => ({ ts: `data.credits === ${index}` })),
  })
  const half = MAX_TS_RULES / 2
  expect(compileRules(flow(many(half), many(half))).steps.length).toBe(3)
  expect(() => compileRules(flow(many(half), many(half + 1)))).toThrow(`at most ${MAX_TS_RULES}`)
})

test('#264 DF-3 a definition that nobody could fill in is refused at the push', () => {
  const plain = flow(false)
  const [request] = plain.steps
  if (request === undefined) throw new Error('no step')
  const steps = Array.from({ length: MAX_STEPS + 1 }, (_, index) => ({
    key: `s${index}`,
    targets: [],
  }))
  expect(() => compileRules({ ...plain, steps })).toThrow(`at most ${MAX_STEPS} steps`)
  expect(compileRules({ ...plain, steps: steps.slice(1) }).steps.length).toBe(MAX_STEPS)
  const fields = Array.from({ length: MAX_FIELDS + 1 }, (_, index) => ({
    key: `f${index}`,
    control: 'text' as const,
  }))
  expect(() => compileRules({ ...plain, steps: [{ ...request, fields }] })).toThrow('fields')
})
