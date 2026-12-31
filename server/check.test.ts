import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { apply, emptyState } from '../engine/apply.js'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { contentHash } from '../engine/instance.js'
import { loadSandbox } from '../engine/sandbox.js'
import type { FlowCheck } from '../interface/client/client.js'
import { defaultConfig } from './config.js'
import { createApp } from './http.js'

// Issue #316, AG-6, DF-1, DF-6, DX-6, I8: `POST /api/v1/flows/{slug}/check`. It
// answers what a save would refuse, what the test cases say, and what changes
// for people, and it writes nothing. Who may change the form may check it.

await loadSandbox()

const published = parse(`{
  "schemaVersion": 2,
  "steps": [
    { "key": "request", "targets": [{ "starter": "starter" }],
      "fields": [{ "key": "days", "control": "number", "label": "Days", "required": true }] },
    { "key": "manager", "targets": [{ "manager-of": "starter" }], "outcomes": ["approve"],
      "skipWhen": { "<=": [{ "var": "days" }, 2] } },
    { "key": "office", "targets": [{ "team": "office" }], "outcomes": ["approve"] }
  ]
}`)

const cases = {
  people: { ana: { manager: 'ben' } },
  teams: { office: ['kofi'] },
  starter: 'ana',
  data: { days: 4 },
  cases: [
    { name: 'four days go to the manager', expect: { route: ['request', 'manager', 'office'] } },
  ],
}

function appFor(scope: string) {
  const deps = (id: string) => ({ clock: () => 1, ids: () => id })
  const pushed = push(createFlow('time-off'), published, deps('a'), 'user:dana')
  const { operation } = publish(pushed.flow, deps('b'), 'user:dana')
  const { log } = [pushed.operation, operation].reduce((state, op) => apply(op, state), emptyState)
  const now = Date.now()
  const rows = (text: string): readonly unknown[] => {
    if (/^\s*(insert|update|delete)/.test(text) && !text.includes('sessions')) {
      throw new Error(`a check writes: ${text}`)
    }
    if (text.includes('from sessions')) {
      return [
        {
          id: 'session-1',
          principal_id: 'user:priya',
          csrf_token: 'csrf-1',
          created_at: String(now),
          expires_at: String(now + 3_600_000),
          last_seen_at: String(now),
          revoked_at: null,
          refresh_token: null,
        },
      ]
    }
    if (text.includes('from principals')) {
      return [{ id: 'user:priya', display_name: 'Priya', email: null, groups: [] }]
    }
    if (text.includes('from grants')) {
      return [{ principal: 'user:priya', scopes: [scope], resource: 'flow:time-off' }]
    }
    if (text.includes('from events')) {
      return log.map((event) => ({
        seq: String(event.seq),
        operation_id: event.operationId,
        type: event.type,
        at: String(event.at),
        actor: event.actor ?? null,
        payload: event.payload,
      }))
    }
    return []
  }
  const pool = { query: async (text: string) => ({ rows: rows(text) }) } as unknown as Pool
  const app = createApp(defaultConfig, pool)
  return (body: unknown, slug = 'time-off', csrf = 'csrf-1') =>
    app.request(`/api/v1/flows/${slug}/check`, {
      method: 'POST',
      headers: {
        cookie: `${defaultConfig.session.cookieName}=session-1`,
        'x-csrf-token': csrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
}

test('#316 a check answers the cases, the change and its effect on people (DX-6, DF-6)', async () => {
  const check = appFor('flow.build')
  const steps = published.steps.map((step) =>
    step.key === 'manager' ? { ...step, skipWhen: { '<=': [{ var: 'days' }, 5] } } : step
  )
  const next: FlowDefinition = { ...published, steps }
  const response = await check({ definition: next, cases })
  expect(response.status).toBe(200)
  const answer = (await response.json()) as FlowCheck
  expect(answer).toMatchObject({
    valid: true,
    problems: [],
    publishedVersion: 1,
    needs: 'flow.build',
    draftHash: contentHash(next),
    changes: [{ class: 'structural', path: '/steps/manager/skipWhen' }],
    cases: [
      {
        ok: false,
        holdsOnPublished: true,
        route: ['request', 'office'],
        publishedRoute: ['request', 'manager', 'office'],
      },
    ],
  })
  expect(answer.effect[0]).toContain('who decides')
  expect(answer.warnings.map(({ code }) => code)).toEqual(['unknown-team'])
})

test('#316 a definition with mistakes is an answer and not an error, and so are cases that are wrong', async () => {
  const check = appFor('flow.edit')
  const wrong = (await (
    await check({ definition: { schemaVersion: 2, steps: [{ key: 'a' }] } })
  ).json()) as FlowCheck
  expect(wrong).toMatchObject({
    valid: false,
    changes: [],
    problems: [{ path: '/steps/a/targets' }],
  })
  const misspelled = (await (
    await check({ definition: published, cases: { ...cases, starter: undefined, staff: {} } })
  ).json()) as FlowCheck
  expect(misspelled.problems.map(({ path }) => path)).toEqual(['/cases'])
  expect(misspelled.problems[0]?.message).toContain('staff')
  expect(misspelled.valid).toBe(true)
})

test('#316 whoever may not change the form may not check it, and a body has its limits (I8)', async () => {
  const body = { definition: published }
  expect((await appFor('instance.start')(body)).status).toBe(403)
  const check = appFor('flow.build')
  expect((await check(body, 'another')).status).toBe(403)
  expect((await check(body, 'time-off', 'wrong')).status).toBe(403)
  expect((await check({})).status).toBe(400)
  const many = Array.from({ length: 101 }, () => cases.cases[0])
  expect((await check({ ...body, cases: { ...cases, cases: many } })).status).toBe(400)
})

test('#316 FM-5 cases with a rule that never ends stop, and everybody else gets their turn', async () => {
  const check = appFor('flow.build')
  const steps = published.steps.map((step) =>
    step.key === 'manager' ? { ...step, skipWhen: { ts: 'while (true) {}\nreturn true' } } : step
  )
  const many = Array.from({ length: 100 }, (_, index) => ({ ...cases.cases[0], name: `${index}` }))
  let turns = 0
  const others = setInterval(() => {
    turns += 1
  }, 1)
  const response = await check({
    definition: { ...published, steps },
    cases: { ...cases, cases: many },
  })
  clearInterval(others)
  const answer = (await response.json()) as FlowCheck
  const ran = answer.cases?.length ?? 0
  expect(ran).toBeGreaterThan(0)
  expect(ran).toBeLessThan(100)
  expect(answer.cases?.every(({ ok }) => !ok)).toBe(true)
  expect(answer.problems).toEqual([
    {
      path: '/cases',
      message: `the cases ran for 5 seconds, so ${100 - ran} of 100 did not run; a rule may take too long`,
    },
  ])
  expect(turns).toBeGreaterThanOrEqual(ran - 1)
}, 60_000)
