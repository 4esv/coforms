import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { readModel } from '../../../../app/builder/model.js'
import type { DryRunResult } from '../../../../client/client.js'
import { fieldWords } from '../../../lib/words.js'
import { Store } from '../state/builder.js'
import type { BuilderStore } from '../state/store.js'
import { Result } from './Result.js'

// #317, #318, S20, S21, AS-8, WF-6: a person who is away and has two parts of
// one step has two rows in the result of a test, and each names its part.

// A page in a browser never needs the snapshot of a server, so our hooks pass none.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const useSyncExternalStore: typeof react.useSyncExternalStore = (watch, read, onServer) =>
    react.useSyncExternalStore(watch, read, onServer ?? read)
  return { ...react, useSyncExternalStore }
})
vi.mock('../workflow/people.js', () => ({
  useWorkflowPeople: () => ({ words: (target: string) => target }),
}))

const NAMES: Readonly<Record<string, string>> = { diane: 'Diane Kaplan', priya: 'Priya Natarajan' }

test('#317 #318 the test of a form says for which part somebody is away (AS-8, WF-6)', () => {
  const flow = {
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields: [] },
      {
        key: 'review',
        outcomes: ['approve'],
        parts: [
          { key: 'legal', targets: [{ user: 'diane' }] },
          { key: 'finance', label: 'Money', targets: [{ user: 'diane' }] },
        ],
      },
    ],
  }
  const away = { step: 'review', person: 'diane', standIn: 'priya', until: 0 }
  const part = { required: 1, deciders: ['diane'], unroutable: false }
  const result = {
    actor: 'priya',
    now: 0,
    next: 'review',
    route: { active: ['request', 'review'], skipped: [] },
    assignees: [],
    reads: [],
    writes: [],
    intents: [],
    timers: [],
    names: NAMES,
    completions: [
      {
        step: 'review',
        completion: 'any',
        required: 1,
        deciders: ['diane'],
        unroutable: false,
        parts: [
          { key: 'legal', ...part },
          { key: 'finance', ...part },
        ],
      },
    ],
    away: [
      { ...away, part: 'legal', acts: true },
      { ...away, part: 'finance', acts: false },
    ],
  } as unknown as DryRunResult
  const model = readModel(flow)
  const held = { model, nameOf: (id: string) => NAMES[id] ?? id }
  const store = { subscribe: () => () => undefined, get: () => held } as unknown as BuilderStore
  const fields = fieldWords(flow)
  const screen = h(Result, { result, before: undefined, model, fields, later: 0, busy: false })
  const markup = renderToStaticMarkup(h(Store, { value: store }, screen))
  const rows = [...markup.matchAll(/data-test-away="diane">([^<]*)</g)].map((found) => found[1])
  expect(rows).toEqual([
    expect.stringMatching(/^Legal: Diane Kaplan is away until .*Priya Natarajan stands in\.$/),
    expect.stringMatching(/^Money: Diane Kaplan .*Priya Natarajan stands in but cannot decide/),
  ])
})
