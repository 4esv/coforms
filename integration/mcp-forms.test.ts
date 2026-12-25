import { afterAll, beforeAll, expect, test } from 'vitest'
import { EXAMPLE, EXAMPLE_CASES } from '../mcp/example.js'
import { type Demo, startDemo } from './demo.js'

// Issue #316, AG-6, S19, FM-4, DR-1: what an assistant reads of a form, tries and
// sends, against a real server with the forms and people of the demo.

let demo: Demo
beforeAll(async () => {
  demo = await startDemo('mcpforms')
})
afterAll(async () => {
  await demo?.stop()
})

type Answer = {
  readonly said: string
  readonly isError: boolean
  // biome-ignore lint/suspicious/noExplicitAny: a test reads the data of any tool.
  readonly data: any
}

let keys = 0

/** One assistant of a person: a key, and plain calls of `POST /mcp`. */
async function assistant(
  person: string
): Promise<(tool: string, values: object) => Promise<Answer>> {
  keys += 1
  const { send } = await demo.person(person)
  const made = await send('POST', '/me/agents', {
    name: `Trial ${keys}`,
    may: ['read', 'build', 'fill', 'submit', 'prepare'],
    flows: ['*'],
    expiresAt: Date.now() + 3_600_000,
  })
  const { key } = (await made.json()) as { key: string }
  return async (name, values) => {
    const answered = await fetch(`${demo.origin}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: values },
      }),
    })
    const body = await answered.json()
    if (body.result === undefined) throw new Error(JSON.stringify(body))
    const { result } = body as {
      result: { content: { text: string }[]; structuredContent: unknown; isError?: boolean }
    }
    return {
      said: result.content[0].text,
      data: result.structuredContent,
      isError: result.isError === true,
    }
  }
}

const TRIP = {
  trip: 'Conference on lake ice',
  department: 'Chemistry',
  destination: 'Bergen',
  region: 'International',
  country: 'Norway',
  departs: '2027-03-01',
  returns: '2027-03-05',
  purpose: 'To give a talk.',
  carries_equipment: 'no',
  emergency_contact: 'Ana Reyes',
  emergency_phone: '555 0100',
  airfare: 900,
  lodging: 500,
  meals: 200,
  registration: 420,
  total: 2020,
  payment: 'Reimbursement',
  fund_type: 'Department operating budget',
  cost_center: '20-4110',
}

test('#316 an answer that a submission would refuse is named by try_form, start_request and submit_request alike', async () => {
  const eric = await assistant('Eric Halvorsen')
  const form = 'system-access'
  const read = await eric('read_form', { form })
  const asks = Object.fromEntries(
    read.data.steps[0].asks.map((one: { answer: string }) => [one.answer, one])
  )
  expect(asks.training_complete.accepts).toBe('true, when the person confirms it')
  const answers = {
    summary: 'Read the warehouse',
    access_for: 'me',
    department: 'History',
    system: asks.system.options[0],
    access_level: asks.access_level.options[0],
    data_owner: 'me',
    business_need: 'To report on enrolment.',
    classification: asks.classification.options[0],
    duration: 'Permanent',
    training_complete: false,
  }
  // A key has no right of the organization, so it finds no colleague by name (AG-1, ID-6).
  const named = { ...answers, data_owner: 'Diane Kaplan', training_complete: true }
  const other = await eric('try_form', { form, version: 'published', answers: named })
  expect(other.data.refused).toMatchObject([
    { answer: 'data_owner', problem: expect.stringContaining('the person chooses on the page') },
  ])
  const tried = await eric('try_form', { form, version: 'published', answers })
  expect(tried.data).toMatchObject({
    accepted: false,
    refused: [{ answer: 'training_complete', problem: 'must be ticked' }],
  })
  expect(tried.data.steps.length).toBeGreaterThan(1)

  const started = await eric('start_request', { form, answers })
  expect(started.data).toMatchObject({
    readyToSubmit: false,
    stillMissing: [{ answer: 'training_complete' }],
  })
  const { request } = started.data
  const refused = await eric('submit_request', { request })
  expect(refused).toMatchObject({ isError: true, said: expect.stringContaining('fill_request') })
  // The engine says the same to whoever does not ask the tool (FM-4, A9).
  const { get, send } = await demo.person('Eric Halvorsen')
  const { instanceId, version } = await get(`/instances/${request}`)
  const direct = await send('POST', '/operations', {
    id: crypto.randomUUID(),
    type: 'instance.submitted@1',
    at: Date.now(),
    payload: { instanceId, version, values: {} },
  })
  expect(direct.status).toBe(409)
  expect(await direct.json()).toMatchObject({
    errors: [{ path: 'training_complete', message: 'must be ticked' }],
  })
  await eric('fill_request', { request, answers: { training_complete: true } })
  expect((await eric('submit_request', { request })).isError).toBe(false)
})

test('#316 a file that is missing is asked from a person, with the page where they add it', async () => {
  const monica = await assistant('Monica Alvarez')
  const form = 'travel-authorization'
  const read = await monica('read_form', { form })
  const itinerary = read.data.steps[0].asks.find(
    (one: { onlyAPerson?: boolean }) => one.onlyAPerson === true
  )
  expect(itinerary.when).toEqual([expect.stringMatching(/^required when /)])
  const started = await monica('start_request', { form, answers: TRIP })
  const { request, link } = started.data
  expect(started.said).toContain('Only the person can add')
  const { said } = await monica('submit_request', { request })
  expect(said).toContain('A person has to add')
  expect(said).toContain(link)
  expect(said).not.toContain('fill_request')
})

test('#316 the cases go along with a draft, and a check names the teams', async () => {
  const eric = await assistant('Eric Halvorsen')
  const form = 'loan-cases'
  const checked = await eric('check_form', { form, definition: EXAMPLE, cases: EXAMPLE_CASES })
  expect(checked.data.warnings).toMatchObject([
    { code: 'unknown-team', message: expect.stringContaining('the teams are') },
  ])
  expect(checked.data.cases.at(-1)).toMatchObject({
    holds: true,
    refusedBecause: 'step request: address is required',
  })
  const saved = await eric('save_form_draft', {
    form,
    title: 'Loan',
    definition: EXAMPLE,
    cases: EXAMPLE_CASES,
  })
  expect(saved.data.cases).toEqual({ file: 'loan-cases.cases.json', hold: 5, fail: [] })
})
