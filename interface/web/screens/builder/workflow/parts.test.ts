import { createRef, createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { purchase } from '../../../../../server/demo/flows/purchase.js'
import { type BuilderModel, readModel } from '../../../../app/builder/model.js'
import { fieldWords } from '../../../lib/words.js'
import { Store } from '../state/builder.js'
import { changeWords } from '../state/places.js'
import type { BuilderStore } from '../state/store.js'
import { Diagram, type DiagramProps, factsOf, graphOf } from './Diagram.js'
import { describeStep, partFacts } from './facts.js'
import { layout, PART, partsHeight } from './graph.js'
import { WhoDecides } from './PartsEditor.js'
import { allProblems, workflowProblems } from './problems.js'

// #317, S20, WF-6: a step with parts in the builder: the words, the picture
// with the parts side by side, the settings and what the form warns about.

// A page in a browser never needs the snapshot of a server, so our hooks pass none.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const useSyncExternalStore: typeof react.useSyncExternalStore = (watch, read, onServer) =>
    react.useSyncExternalStore(watch, read, onServer ?? read)
  return { ...react, useSyncExternalStore }
})

const SMALL = { '<=': [{ var: 'total' }, 5000] }
const definition = (parts: readonly object[]) => ({
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [{ key: 'total', control: 'money', label: 'Total', required: true }],
    },
    {
      key: 'review',
      label: 'Reviews',
      outcomes: ['approve', 'reject'],
      transitions: { reject: { end: 'rejected' } },
      deadlineMinutes: 2880,
      parts,
    },
    { key: 'order', targets: [{ user: 'kim' }], outcomes: ['approve'] },
  ],
})
const PARTS = [
  { key: 'legal', targets: [{ team: 'legal' }] },
  { key: 'finance', targets: [{ team: 'finance' }], completion: { count: 2 }, skipWhen: SMALL },
  { key: 'it', label: 'IT', targets: [{ user: 'jo' }] },
  { key: 'safety', targets: [{ user: 'jo' }, { user: 'kim' }] },
]
const NAMES: Readonly<Record<string, string>> = {
  'team:legal': 'Legal office',
  'team:finance': 'Finance office',
  jo: 'Jo Park',
  kim: 'Kim Rhee',
}
const words = (target: string): string => NAMES[target.replace(/^user:/, '')] ?? target
const people = { words, membersOf: () => ['a', 'b', 'c'] }
const open = (parts: readonly object[] = PARTS) => {
  const flow = definition(parts)
  return { model: readModel(flow), fields: fieldWords(flow) }
}

const wordsOf = (markup: string): string =>
  markup
    .replace(/<style[^>]*>.*?<\/style>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')

function inBuilder(model: BuilderModel, screen: ReactNode): string {
  const held = { model, directory: { users: [], teams: [], groups: [] } }
  const store = { subscribe: () => () => undefined, get: () => held } as unknown as BuilderStore
  return renderToStaticMarkup(h(Store, { value: store }, screen))
}

test('#317 WF-6 each part says who decides, how many, and when it is not needed', () => {
  const { model, fields } = open()
  const review = model.steps[1]
  if (review === undefined) throw new Error('no step')
  expect(partFacts(review, words, fields).map(({ name, who, rule }) => [name, who, rule])).toEqual([
    ['Legal', 'Legal office', 'One of them approves'],
    ['Finance', 'Finance office', '2 approvals'],
    ['IT', 'Jo Park', ''],
    ['Safety', 'Jo Park or Kim Rhee', 'One of them approves'],
  ])
  expect(describeStep(model, 1, words, fields)).toContain(
    'All 4 parts must approve. Legal: Legal office. Finance: Finance office, not needed when Total is at most'
  )
})

test('#317 WF-6 the diagram draws the parts side by side, and the step makes room for them', () => {
  const { model, fields } = open()
  const problems = workflowProblems(model, people)
  const props: DiagramProps = {
    model,
    fields,
    words,
    problems,
    selected: 'review',
    zoom: 1,
    canBuild: true,
    starters: undefined,
    onSelect: () => undefined,
    onOpen: () => undefined,
    onAdd: () => undefined,
    onMove: () => undefined,
    onRemove: () => undefined,
    here: () => null,
    canvas: createRef(),
  }
  const graph = graphOf(props)
  const plain = layout(
    { ...model, steps: model.steps.map((step) => ({ ...step, parts: [] })) },
    (index) => factsOf(model, index, words, problems).length
  )
  // Four parts are two rows of at most three.
  expect(partsHeight(4)).toBeGreaterThan(2 * PART)
  expect((graph.nodes[1]?.height ?? 0) - (plain.nodes[1]?.height ?? 0)).toBe(partsHeight(4))
  const markup = renderToStaticMarkup(h(Diagram, { ...props, graph }))
  expect(markup.match(/data-part="/g)).toHaveLength(4)
  expect(markup).toContain('grid-template-columns:repeat(3, 1fr)')
  expect(markup).toMatch(/data-part="finance" data-maybe=""/)
  expect(wordsOf(markup)).toMatch(
    /All 4 parts must approve .*Legal Legal office Finance Finance office IT Jo Park Safety/
  )
})

test('#317 WF-6 the settings of a step list its parts, and a step can go back to one group', () => {
  const { model, fields } = open([
    { key: 'legal', targets: [{ team: 'legal' }] },
    { key: 'it', targets: [] },
  ])
  const [, step, order] = model.steps
  if (step === undefined || order === undefined) throw new Error('no steps')
  const shared = { model, fields, people, locked: false, edit: () => undefined }
  const markup = inBuilder(model, h(WhoDecides, { ...shared, step, index: 1 }))
  const said = wordsOf(markup)
  expect(said).toContain('One group of people')
  expect(said).toContain('Several parts side by side')
  expect(said).toMatch(/Legal Legal office\. One of them approves/)
  // The part without people is open, because the step cannot go out without them.
  expect(markup).toMatch(/aria-expanded="true"[^>]*>(?:(?!<\/button>).)*It/)
  expect(said).toContain('Nobody would get this step.')
  expect(said).toMatch(/Leave this part out .*Never\. Every request asks it\./)
  expect(markup).toContain('data-add-part')
  const one = wordsOf(inBuilder(model, h(WhoDecides, { ...shared, step: order, index: 2 })))
  expect(one).toContain('Who acts on it')
  expect(one).not.toContain('Add part')
})

test('#317 S20 the form warns about a part without people and a step that can leave itself out', () => {
  const said = (parts: readonly object[]) => {
    const { model } = open(parts)
    return workflowProblems(model, people).map(({ level, words }) => `${level}: ${words}`)
  }
  expect(said(PARTS)).toEqual([])
  expect(said([PARTS[0] as object, { key: 'it', targets: [] }])).toEqual([
    'error: It (Reviews) has no assignee',
  ])
  expect(
    said([
      { key: 'legal', targets: [{ user: 'jo' }], completion: { count: 2 }, skipWhen: SMALL },
      { key: 'it', targets: [{ user: 'jo' }], skipWhen: SMALL },
    ])
  ).toEqual([
    'warning: Legal (Reviews) needs 2 approvals, and one person is assigned now',
    'warning: Every part of Reviews has a condition, so a request can pass it without a decision',
  ])
})

test('#317 the purchase of the demo, whose people stand in its parts, has no error', () => {
  const cast = { user: (key: string) => key, team: (key: string) => key } as never
  const definition = purchase.definition(cast) as unknown as Record<string, unknown>
  const everybody = { membersOf: () => ['jo', 'lee', 'ann'], words: (target: string) => target }
  const found = allProblems(readModel(definition), everybody)
  expect(found.filter(({ level }) => level === 'error')).toEqual([])
})

test('#317 DF-6 a change of a part is said in words', () => {
  const { model } = open()
  const change = (path: string, message: string, after?: unknown) =>
    changeWords({ model, targetWords: words }, {
      path,
      message,
      after,
    } as unknown as Parameters<typeof changeWords>[1])
  const at = '/steps/review/parts/it'
  expect(change(at, 'a part was added to step review: it')).toBe('Reviews: IT is new')
  expect(change('/steps/review/parts/old', 'a part was removed from step review: old')).toBe(
    'Reviews: Old is removed'
  )
  expect(change(`${at}/targets`, 'changed', [{ team: 'legal' }])).toBe(
    'Reviews: IT: Assignees is now “Legal office”'
  )
})
