import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { Conflict } from '../../../../app/builder/merge.js'
import { readModel } from '../../../../app/builder/model.js'
import { Store } from '../state/builder.js'
import type { BuilderStore } from '../state/store.js'
import { Changed, ConflictBox, Here } from './parts.js'

// #294, RT-2, S03, A1: what a person reads about the others in one form.

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const useSyncExternalStore: typeof react.useSyncExternalStore = (watch, read, onServer) =>
    react.useSyncExternalStore(watch, read, onServer ?? read)
  return { ...react, useSyncExternalStore }
})

const definition = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], outcomes: ['submit'] },
    { key: 'finance', targets: [{ user: 'omar' }], outcomes: ['approve'] },
  ],
}

function read(part: ReturnType<typeof h>, conflicts: readonly Conflict[] = []): string {
  const view = {
    definition,
    model: readModel(definition),
    conflicts,
    authors: new Map([
      ['step:request/field:cost', 'Dana Ruiz'],
      ['step:finance', 'Dana Ruiz'],
    ]),
    recent: new Map([['step:finance', { who: 'Dana Ruiz', what: 'Assignees' }]]),
    people: [{ id: 'dana', displayName: 'Dana Ruiz', where: 'step:finance/Due after' }],
    targetWords: (target: string) => ({ 'user:omar': 'Omar', 'user:kim': 'Kim' })[target] ?? '',
  }
  const store = { get: () => view, subscribe: () => () => undefined } as unknown as BuilderStore
  const markup = renderToStaticMarkup(h(Store, { value: store }, part))
  return markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
}

test('#294 A1 a field that I removed has its two versions at the step', () => {
  const path = '/steps/request/fields/cost'
  const theirs = { key: 'cost', control: 'number', label: 'Amount' }
  const words = read(h(ConflictBox, { place: 'step:request' }), [
    { path, base: undefined, mine: undefined, theirs },
  ])
  expect(words).toContain('You and Dana Ruiz both changed Amount')
  expect(words).toContain('Removed')
  expect(words).toContain('Kept as “Amount”')
})

test('#294 WF-6 two versions of who decides name the people and the parts', () => {
  const parts = [
    { key: 'legal', label: 'Legal', targets: [{ user: 'kim' }], completion: { count: 2 } },
    { key: 'risk', targets: [] },
  ]
  const words = read(h(ConflictBox, { place: 'step:finance' }), [
    {
      path: '/steps/finance/targets',
      base: {},
      mine: {},
      theirs: { targets: [], parts },
      together: ['targets', 'parts'],
    },
  ])
  expect(words).toContain('You and Dana Ruiz both changed who decides')
  expect(words).toContain('You set Omar')
  expect(words).toContain('Legal: Kim, 2 of them; Risk: Nobody')
})

test('#294 RT-2 a change stands beside the settings, and only there', () => {
  expect(read(h(Changed, { place: 'step:finance' }))).toContain('Dana Ruiz changed Assignees')
  expect(read(h(Changed, { place: 'flow' }))).toBe('')
  expect(read(h(Here, { place: 'step:finance' }))).not.toBe('')
  expect(read(h(Here, { place: 'step:request' }))).toBe('')
})
