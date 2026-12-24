import { describe, expect, it } from 'vitest'
import { type Condition, readModel, writeDefinition } from '../../../../app/builder/model.js'
import { fieldWords } from '../../../lib/words.js'
import { addStepAt, orderAfter, setOutcomeWay } from './acts.js'
import {
  comparisonOn,
  drawnRoot,
  fromSource,
  readableFields,
  sourceOf,
  toTypeScript,
  undrawn,
  unfinished,
  valueFor,
  withField,
} from './condition.js'
import { decisionWords, describeStep, lengthOf, outcomesOf, timeWords, wayWords } from './facts.js'
import { GAP, layout, lineOf } from './graph.js'
import { stepsWithoutEnd, workflowProblems } from './problems.js'

const definition = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'total', control: 'money', label: 'Total', required: true },
        { key: 'kind', control: 'select', label: 'Kind', options: ['A', 'B'] },
      ],
    },
    {
      key: 'review',
      targets: [{ team: 'procurement' }],
      outcomes: ['approve', 'escalate', 'reject', 'send_back'],
      transitions: {
        escalate: { to: 'director' },
        reject: { end: 'rejected', comment: 'required' },
      },
      reminderMinutes: 1440,
      deadlineMinutes: 7200,
    },
    {
      key: 'finance',
      targets: [{ user: 'u1' }],
      outcomes: ['approve', 'send_back'],
      skipWhen: { '<=': [{ var: 'total' }, 10000] },
    },
    {
      key: 'director',
      targets: [{ user: 'u2' }],
      outcomes: ['approve', 'back'],
      transitions: { back: { to: 'review' } },
    },
  ],
}
const model = readModel(definition)
const fields = fieldWords(definition)
const words = (target: string): string => target
const people = { words, membersOf: () => ['a', 'b'] }

describe('the words of a step', () => {
  it('says how long, who decides and when it is due', () => {
    expect(lengthOf(1440)).toBe('1 day')
    expect(lengthOf(90)).toBe('90 minutes')
    expect(timeWords(model.steps[1] as never)).toBe('Due in 5 days, reminder every day')
    expect(decisionWords(model.steps[1] as never)).toBe('The first person to claim it decides')
    expect(decisionWords(model.steps[2] as never)).toBe('One person decides')
  })

  it('names where each outcome leads', () => {
    const ways = outcomesOf(model, 1).map((entry) => wayWords(model, entry.way))
    expect(ways).toEqual(['Finance', 'Director', 'Ends as Rejected', 'Back to an earlier step'])
    expect(outcomesOf(model, 3).map((entry) => wayWords(model, entry.way))).toEqual([
      'Completed',
      'Back to Review',
    ])
    expect(outcomesOf(model, 1).map((entry) => entry.comment)).toEqual([false, false, true, true])
  })

  it('describes a skipped step in one sentence', () => {
    expect(describeStep(model, 2, words, fields)).toContain(
      'Skipped when Total is at most 10,000.00'
    )
  })
})

describe('the diagram', () => {
  const graph = layout(model, () => 3)

  it('puts the steps under each other with one gap between them', () => {
    const [first, second] = graph.nodes
    expect(second?.y).toBe((first?.y ?? 0) + (first?.height ?? 0) + GAP)
    expect(graph.finish.y).toBeGreaterThan(graph.nodes.at(-1)?.y ?? 0)
  })

  it('draws one end for each outcome that ends, and one run for each destination', () => {
    expect(graph.ends.map((end) => end.result)).toEqual(['rejected'])
    const runs = graph.edges.map(
      (edge) => / trunk \d+$/.exec(edge.id) && edge.id.split(' trunk')[0]
    )
    expect([...new Set(runs.filter(Boolean))].sort()).toEqual([
      'back earlier',
      'back review',
      'forward director',
    ])
  })

  it('leads a return into every earlier step', () => {
    const into = graph.edges.filter((edge) => edge.id.startsWith('back earlier to '))
    expect(into.map((edge) => edge.id)).toEqual([
      'back earlier to request',
      'back earlier to review',
    ])
    expect(into.every((edge) => edge.arrow)).toBe(true)
  })

  it('never lets two lines enter a step at one point', () => {
    const ends = graph.edges
      .filter((edge) => edge.arrow && (edge.kind === 'back' || edge.kind === 'forward'))
      .map((edge) => edge.path.slice(edge.path.lastIndexOf('L')))
    expect(new Set(ends).size).toBe(ends.length)
  })

  it('rounds the corners of a line and keeps its ends', () => {
    expect(
      lineOf([
        [0, 0],
        [20, 0],
        [20, 30],
      ])
    ).toBe('M0 0L14 0Q20 0 20 6L20 30')
  })
})

describe('conditions', () => {
  const [total, kind] = readableFields(model, 2)

  it('offers what the earlier steps ask, with a comparison that fits', () => {
    expect(readableFields(model, 2).map((entry) => entry.key)).toEqual(['total', 'kind'])
    expect(comparisonOn(total)).toEqual({ kind: 'compare', op: '>', left: 'total', right: '' })
    const moved = withField({ kind: 'compare', op: '>', left: 'total', right: 5 }, kind as never)
    expect(moved).toEqual({ kind: 'compare', op: '==', left: 'kind', right: '' })
    expect(valueFor(kind?.field, 'in', 'A')).toEqual(['A'])
  })

  it('knows when one is not complete', () => {
    expect(unfinished(comparisonOn(total))).toBe(true)
    expect(unfinished({ kind: 'compare', op: '>', left: 'total', right: 0 })).toBe(false)
    expect(unfinished({ kind: 'group', op: 'and', items: [] })).toBe(true)
  })

  it('goes on in TypeScript and comes back as it was written', () => {
    const tree: Condition = {
      kind: 'group',
      op: 'and',
      items: [
        { kind: 'compare', op: '>', left: 'total', right: 50000 },
        { kind: 'not', item: { kind: 'compare', op: 'in', left: 'kind', right: ['A'] } },
      ],
    }
    expect(toTypeScript(tree)).toBe('data.total > 50000 && !(["A"].includes(data.kind))')
    const written = fromSource({ source: 'data.total > 1', label: 'Over one' })
    expect(sourceOf(written)).toEqual({ source: 'data.total > 1', label: 'Over one' })
  })
})

describe('the condition builder', () => {
  const total: Condition = { kind: 'compare', op: '>', left: 'total', right: 1 }
  const kind: Condition = { kind: 'compare', op: '==', left: 'kind', right: 'A' }

  it('draws a negation as the mode of its group, and writes the same tree back', () => {
    const trees: Condition[] = [
      total,
      { kind: 'group', op: 'or', items: [total, kind] },
      { kind: 'not', item: { kind: 'group', op: 'or', items: [total, kind] } },
      {
        kind: 'not',
        item: { kind: 'group', op: 'and', items: [total, { kind: 'not', item: kind }] },
      },
      { kind: 'group', op: 'and', items: [fromSource({ source: 'true', label: '' }), kind] },
    ]
    for (const tree of trees) expect(undrawn(drawnRoot(tree))).toEqual(tree)
    expect(drawnRoot(trees[2]).mode).toBe('none')
    expect(drawnRoot(trees[3]).mode).toBe('not-all')
  })
})

describe('problems', () => {
  it('finds nothing to stop a good workflow', () => {
    expect(workflowProblems(model, people).filter((entry) => entry.level === 'error')).toEqual([])
    expect(stepsWithoutEnd(model)).toEqual([])
  })

  it('names what stops a publish first', () => {
    const broken = readModel(definition)
    const [, review, finance] = broken.steps
    if (review === undefined || finance === undefined) throw new Error('no steps')
    review.completion = '3'
    finance.targets = []
    finance.raw = { ...finance.raw, targets: [] }
    finance.skipWhen = { kind: 'compare', op: '==', left: 'gone', right: 1 }
    finance.transitions = { approve: { to: 'nowhere' } }
    const found = workflowProblems(broken, people)
    expect(found.map((entry) => entry.level).slice(0, 4)).toEqual([
      'error',
      'error',
      'error',
      'error',
    ])
    expect(found.map((entry) => entry.words)).toContain('Finance has no assignee')
    expect(found.map((entry) => entry.words)).toContain(
      'Review needs 3 approvals, and 2 people are assigned now'
    )
    expect(found.map((entry) => entry.words)).toContain(
      'No outcome of Finance ever finishes the request'
    )
  })
})

describe('edits', () => {
  it('adds a step that shows the answers so far, changes none and refuses with an end', () => {
    const next = readModel(definition)
    const key = addStepAt(next, 1, 'Budget check')
    expect(key).toBe('budget_check')
    const [, added] = writeDefinition(next).steps as Record<string, unknown>[]
    expect(added).toEqual({
      key: 'budget_check',
      targets: [{ 'manager-of': 'starter' }],
      fields: [
        { key: 'total', control: 'money', label: 'Total' },
        { key: 'kind', control: 'select', label: 'Kind', options: ['A', 'B'] },
      ],
      outcomes: ['approve', 'reject', 'send_back'],
      transitions: { reject: { end: 'rejected', comment: 'required' } },
    })
  })

  it('leads an outcome elsewhere and keeps its comment', () => {
    const next = readModel(definition)
    const review = next.steps[1]
    if (review === undefined) throw new Error('no step')
    setOutcomeWay(review, 'reject', 'step:director')
    expect(review.transitions.reject).toEqual({ to: 'director', comment: 'required' })
    setOutcomeWay(review, 'reject', 'next')
    expect(review.transitions.reject).toEqual({ next: true, comment: 'required' })
    setOutcomeWay(review, 'escalate', 'next')
    expect(review.transitions.escalate).toBeUndefined()
  })

  it('says which steps read or name a step that would then come later', () => {
    expect(orderAfter(readModel(definition), 'finance', 1)).toEqual([])
  })
})
