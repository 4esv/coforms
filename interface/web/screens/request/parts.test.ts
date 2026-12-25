import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { InstanceView } from '../../../client/client.js'
import { SessionContext, type SessionValue } from '../../lib/session.js'
import { Approvals } from './Approvals.js'
import { Decide } from './Decide.js'
import { useDecision } from './useDecision.js'

// #317, S20, WF-6: a step with parts on the page of a request, as markup. The
// engine says who decides for which part; the page shows it and asks a person
// who is in two parts which one they mean.

// A page in a browser never needs the snapshot of a server, so our hooks pass none.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const useSyncExternalStore: typeof react.useSyncExternalStore = (watch, read, onServer) =>
    react.useSyncExternalStore(watch, read, onServer ?? read)
  return { ...react, useSyncExternalStore }
})

const NAMES = { ana: 'Ana Ortiz', bo: 'Bo Marsh', kim: 'Kim Rhee' }

const view = (
  parts: readonly object[],
  decisions: readonly object[] = [],
  more: object = {}
): InstanceView =>
  ({
    instanceId: 'i',
    number: 'REQ-1',
    version: 4,
    names: NAMES,
    values: {},
    fields: [{ key: 'amount', label: 'Amount', control: 'money' }],
    editable: [],
    required: [],
    visible: [],
    previousSteps: ['request'],
    allowedOutcomes: ['approve', 'reject', 'send_back'],
    canDecide: true,
    status: { currentStep: 'review', state: 'in-progress', step: 2, totalSteps: 3, skipped: [] },
    tracker: [
      { key: 'request', state: 'completed' },
      {
        key: 'review',
        label: 'Reviews',
        state: 'opened',
        required: 3,
        approves: 'approve',
        decisions,
        parts,
      },
      { key: 'order', state: 'not-reached' },
    ],
    ...more,
  }) as unknown as InstanceView

const LEGAL = { key: 'legal', state: 'approved', pending: [] }
const FINANCE = { key: 'finance', state: 'waiting', pending: ['bo', 'kim'], required: 2 }
const IT = { key: 'it', label: 'IT', state: 'waiting', pending: ['bo'] }
const SAFETY = {
  key: 'safety',
  state: 'skipped',
  condition: { '<=': [{ var: 'amount' }, 500] },
}

/** The parts that the server says are the reader's. */
const mine = (...keys: readonly string[]) => ({
  myParts: keys.map((key) => ({ key, allowedOutcomes: ['approve', 'reject'] })),
})

/** The words of the markup, with one space between them. */
const wordsOf = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

function render(me: keyof typeof NAMES, screen: ReactNode): string {
  const principal = { id: me, displayName: NAMES[me], email: `${me}@example.org` }
  const session = { me: principal, can: () => false } as unknown as SessionValue
  return renderToStaticMarkup(h(SessionContext, { value: session }, screen))
}

function Bar({ shown }: { readonly shown: InstanceView }): ReactNode {
  const decision = useDecision(shown, undefined, async () => undefined)
  return h(Decide, {
    view: shown,
    row: undefined,
    decision,
    number: 'REQ-1',
    acting: false,
    waits: false,
    problem: undefined,
    acts: new Map(),
    overtaken: undefined,
    labelOf: (field) => field,
    onShowForm: () => undefined,
    onDone: () => undefined,
  })
}

test('#317 S20 the path has a line for each part, its people and what came of it', () => {
  const made = [{ actor: 'ana', outcome: 'approve', part: 'legal', at: 5, comment: 'Fine by us' }]
  const words = wordsOf(
    render('kim', h(Approvals, { view: view([LEGAL, FINANCE, IT, SAFETY], made) }))
  )
  expect(words).toContain('Reviews 1 of 3 parts approved')
  expect(words).toMatch(/Legal Approved .*Ana Ortiz Approved .*Fine by us Finance 0 of 2 approved/)
  expect(words).toMatch(/Finance 0 of 2 approved .*Bo Marsh .*You IT Waiting .*Bo Marsh Safety/)
  expect(words).toContain('Safety Not needed: only when Amount is over 500')
})

test('#317 S20 a preview says in one sentence who the request waits for', () => {
  const words = wordsOf(
    render('kim', h(Approvals, { view: view([LEGAL, FINANCE, IT]), compact: true }))
  )
  expect(words).toContain('Waits for Finance and IT. Legal approved.')
})

test('#317 WF-6 the bar names the one part that the reader decides for', () => {
  const markup = render('kim', h(Bar, { shown: view([LEGAL, FINANCE, IT], [], mine('finance')) }))
  expect(wordsOf(markup)).toContain('Reviews: Finance 1 of 3 parts approved')
  expect(markup).not.toContain('Decide for')
  expect(markup).toMatch(/data-outcome="approve"/)
  expect(markup).not.toMatch(
    /aria-disabled="true"[^>]*data-outcome|data-outcome="approve"[^>]* disabled/
  )
})

test('#317 WF-6 the bar asks a person in two parts which one they decide for', () => {
  const markup = render(
    'bo',
    h(Bar, { shown: view([LEGAL, FINANCE, IT], [], mine('finance', 'it')) })
  )
  expect(wordsOf(markup)).toMatch(
    /Decide for .*Each one takes a decision of its own\. .*Finance .*IT/
  )
  const approve = /<button[^>]*data-outcome="approve"[^>]*>/.exec(markup)?.[0]
  expect(approve).toMatch(/disabled/)
})

test('#318 AS-8 the bar says for whom the reader decides in each part', () => {
  const [finance, it] = mine('finance', 'it').myParts
  const both = { myParts: [finance, { ...it, standsFor: 'ana' }], standsFor: undefined }
  const words = wordsOf(render('kim', h(Bar, { shown: view([LEGAL, FINANCE, IT], [], both) })))
  expect(words).toMatch(/Decide for .*Finance .*IT .*For Ana Ortiz/)
  expect(words).not.toContain('You decide for')
  const one = { myParts: [{ ...it, allowedOutcomes: ['approve'], standsFor: 'ana' }] }
  const alone = render('kim', h(Bar, { shown: view([LEGAL, FINANCE, IT], [], one) }))
  expect(wordsOf(alone)).toContain('Reviews: IT You decide for Ana Ortiz')
  // Ana may not reject here, so the bar does not offer it.
  expect(alone).toContain('data-outcome="approve"')
  expect(alone).not.toContain('data-outcome="reject"')
})

test('#318 AS-8 a part names who decided in the place of whom, and who is away', () => {
  const made = [{ actor: 'kim', standsFor: 'ana', outcome: 'approve', part: 'legal', at: 5 }]
  const note = { until: '2026-07-14', standIn: { id: 'kim', displayName: 'Kim Rhee' } }
  const words = wordsOf(
    render('bo', h(Approvals, { view: view([LEGAL, FINANCE, IT], made, { away: { bo: note } }) }))
  )
  expect(words).toMatch(/Legal Approved .*Kim Rhee for Ana Ortiz Approved/)
  expect(words).toMatch(/IT Waiting .*You .*Kim Rhee stands in/)
})

test('#317 AG-4 a prepared decision shows on its part, and the choice of the part says that there is one', () => {
  const legal = { ...FINANCE, key: 'legal', label: 'Legal' }
  const [own, it] = mine('legal', 'it').myParts
  const prepared = {
    id: 'p',
    agent: { id: 'a', name: 'Desk helper' },
    forPerson: 'kim',
    standsFor: 'ana',
    part: 'legal',
    outcome: 'approve',
    because: [{ text: 'We wrote it.' }],
    at: 5,
    outdated: false,
  }
  const shown = (more: object): string =>
    wordsOf(render('kim', h(Bar, { shown: view([legal, IT], [], more) })))
  const both = shown({ myParts: [{ ...own, standsFor: 'ana' }, it], prepared: [prepared] })
  expect(both).toMatch(/Legal For Ana Ortiz\. Prepared by Desk helper IT/)
  expect(both).not.toContain('We wrote it.')
  const one = shown({ myParts: [{ ...own, standsFor: 'ana' }], prepared: [prepared] })
  expect(one).toContain('Prepared by Desk helper , for you, in the place of Ana Ortiz (Legal)')
  expect(shown({ myParts: [it], prepared: [prepared] })).not.toContain('Desk helper')
})
