import { expect, test } from 'vitest'
import { readCases } from '../engine/caseFile.js'
import { checkCases, checkDefinition } from '../engine/check.js'
import { type FlowDefinition, type JsonValue, parse } from '../engine/definition.js'
import { dryRun } from '../engine/dryrun.js'
import { STARTER_DEFINITION } from '../engine/flow.js'
import { contentHash } from '../engine/instance.js'
import { Api, type Call } from './api.js'
import { EXAMPLE, EXAMPLE_CASES } from './example.js'
import { GUIDE } from './guide.js'
import { TOOLS } from './kit.js'
import type { JsonObject } from './protocol.js'
import { runTool } from './tool.js'

// Issue #316, AG-6, DR-1, DX-6, FM-2, FM-4: what an assistant reads before a
// request exists. Each test is a mistake that a trial assistant made because an
// answer said less than was so. integration/mcp-forms.test.ts asks a server.

const definition: FlowDefinition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: [
          {
            key: 'what',
            fields: [
              { key: 'value', control: 'money', label: 'Value', required: true },
              { key: 'items', control: 'repeating', label: 'Items: name, asset tag and quantity' },
              { key: 'off_campus', control: 'yes-no', label: 'Off campus?', required: true },
              { key: 'keeper', control: 'user', label: 'Keeper' },
            ],
          },
          {
            key: 'where',
            fields: [
              { key: 'address', control: 'text', label: 'Address' },
              { key: 'plan', control: 'file', label: 'Safety plan' },
            ],
          },
          { key: 'end', fields: [{ key: 'agree', control: 'checkbox', required: true }] },
        ],
        rules: [
          {
            when: { '==': [{ var: 'off_campus' }, 'yes'] },
            effect: 'require',
            targets: ['address', 'plan'],
          },
          {
            when: { '==': [{ var: 'off_campus' }, 'no'] },
            effect: 'hide',
            targets: ['section:where'],
          },
        ],
      },
      {
        key: 'chair',
        label: 'Chair approval',
        targets: [{ team: 'chairs' }],
        skipWhen: { '<=': [{ var: 'value' }, 2500] },
        outcomes: ['approve', 'send_back'],
      },
      {
        key: 'desk',
        targets: [{ field: 'keeper' }],
        fields: [{ key: 'serial', control: 'text', required: true }],
        editable: ['serial'],
        outcomes: ['approve'],
      },
    ],
  })
)

const SAM = '00000000-0000-4000-8000-000000000001'
const KIM = '00000000-0000-4000-8000-000000000002'
const NAMES = { [SAM]: 'Sam Reed', [KIM]: 'Kim Park' }

/** The few reads that the tools for forms make, answered by the engine. */
const server: Call = async (method, path, body) => {
  const ok = (answer: unknown) => ({ status: 200, body: answer })
  const [route] = path.split('?')
  const sent = (body ?? {}) as JsonObject
  if (route === '/api/v1/session') {
    return ok({ principal: { id: SAM, displayName: 'Sam Reed' }, agent: { id: 'a' } })
  }
  if (route === '/api/v1/search') {
    return ok({ people: path.includes('Kim') ? [{ id: KIM, displayName: 'Kim Park' }] : [] })
  }
  if (route === '/api/v1/teams') return ok([{ name: 'chairs', members: [KIM] }])
  if (route === '/api/v1/flows') return ok([{ slug: 'loan', title: 'Loan', updatedAt: 1 }])
  if (route === '/api/v1/flows/fresh/draft') {
    const changes = [{ message: 'a step was removed: start' }]
    if (method === 'PUT') return ok({ version: 1, draftHash: 'h2', changes })
    return ok({
      version: 1,
      draftHash: contentHash(STARTER_DEFINITION),
      definition: STARTER_DEFINITION,
    })
  }
  if (route === '/api/v1/flows/loan/draft' || route === '/api/v1/flows/loan') {
    if (method === 'PUT') return ok({ version: 1, draftHash: 'h2', changes: [] })
    return ok({ version: 1, draftHash: 'h1', definition })
  }
  if (/^.api.v1.flows.(?:loan|fresh).check$/.test(route)) {
    const checked = checkDefinition(sent.definition, ['chairs'])
    if (checked.definition === undefined) throw new Error(JSON.stringify(checked.problems))
    return ok({
      valid: true,
      ...checked,
      draftHash: contentHash(checked.definition),
      changes: [],
      needs: 'flow.build',
      effect: [],
      ...(sent.cases === undefined
        ? {}
        : { cases: checkCases(checked.definition, readCases(sent.cases)) }),
    })
  }
  if (route === '/api/v1/flows/loan/dry-run') {
    const data = sent.data as Readonly<Record<string, JsonValue>>
    if (data.off_campus === undefined) {
      return {
        status: 422,
        body: { code: 'rule-failed', error: 'step desk: var path off_campus is not in the data' },
      }
    }
    const resolve = (target: object): readonly string[] =>
      'starter' in target
        ? [SAM]
        : 'team' in target
          ? [KIM, SAM]
          : typeof data.keeper === 'string'
            ? [data.keeper]
            : []
    const run = dryRun({ definition, data, actor: SAM, resolve, now: 1 })
    return ok({ version: 'draft', actor: SAM, now: 1, ...run, names: NAMES })
  }
  throw new Error(`no answer for ${method} ${path}`)
}
const use = async (tool: string, values: JsonObject) => {
  const found = TOOLS.find(({ name }) => name === tool)
  if (found === undefined) throw new Error(`no tool ${tool}`)
  const { content, structuredContent, isError } = await runTool(
    found,
    values,
    new Api({ call: server, clock: () => 1, ids: () => 'id', origin: 'https://forms.example.org' })
  )
  // biome-ignore lint/suspicious/noExplicitAny: a test reads the data of any tool.
  return { said: content[0].text, data: structuredContent as any, isError }
}
const RIGHT = { value: 900, off_campus: 'no', agree: true, keeper: 'Kim Park' }

test('#316 try_form says what a submission would refuse, by field, and still shows the way', async () => {
  const { said, data } = await use('try_form', {
    form: 'loan',
    answers: { value: 'lots', off_campus: 'yes', agree: false, colour: 'red' },
  })
  expect(data.accepted).toBe(false)
  expect(data.refused).toMatchObject([
    { answer: 'colour', problem: expect.stringContaining('asks no such answer') },
    { answer: 'value', label: 'Value', problem: 'must be a number', accepts: expect.any(String) },
    { answer: 'address', label: 'Address', problem: 'is required' },
    { answer: 'agree', problem: 'must be ticked' },
  ])
  // A file is no mistake of the assistant: only a person can add it.
  expect(data.aPersonAdds).toEqual(['Safety plan'])
  expect(said).toContain('would be refused')
  expect(said).not.toContain('With these answers the request goes through')
  expect(data.steps.length).toBeGreaterThan(0)
})

test('#316 try_form takes what start_request takes: a label for a key, and a name for a person', async () => {
  const { said, data } = await use('try_form', {
    form: 'loan',
    answers: { Value: 9000, 'off campus?': 'no', agree: true, keeper: 'Kim Park' },
  })
  expect(data).toMatchObject({ accepted: true, refused: [], aPersonAdds: [] })
  expect(said).toContain('With these answers the request goes through 3 steps')
  expect(data.steps.at(-1).people).toEqual(['Kim Park'])
  const unknown = await use('try_form', { form: 'loan', answers: { ...RIGHT, keeper: 'Nobody' } })
  expect(unknown.data.refused).toMatchObject([
    { answer: 'keeper', problem: expect.stringContaining('finds nobody called') },
  ])
})

test('#316 try_form shows where every button leads, and where the person who asks would decide', async () => {
  const { said, data } = await use('try_form', {
    form: 'loan',
    answers: { ...RIGHT, value: 9000 },
  })
  const [, chair, desk] = data.steps
  expect(chair.outcomes).toEqual([
    { outcome: 'approve', leadsTo: 'the step desk' },
    { outcome: 'send_back', leadsTo: 'an earlier step that the person names' },
  ])
  expect([chair.asksWhoStarted, desk.asksWhoStarted]).toEqual([true, undefined])
  expect(said).toContain('could decide on their own request at "Chair approval"')
})

test('#316 a condition without its answer names the other required answers in the same call', async () => {
  const { said, isError } = await use('try_form', { form: 'loan', answers: { value: 900 } })
  expect(isError).toBe(true)
  expect(said).toContain('reads the answer off_campus')
  expect(said).toContain('agree')
})

test('#316 read_form says when a field is required, hidden or left out, and the columns of a table', async () => {
  const { data } = await use('read_form', { form: 'loan' })
  const asks = Object.fromEntries(
    data.steps[0].asks.map((field: JsonObject) => [field.answer, field])
  )
  expect(asks.address).toMatchObject({
    required: false,
    when: ['required when off_campus == "yes"', 'hidden when off_campus == "no"'],
  })
  expect(asks.value).not.toHaveProperty('when')
  expect(asks.items.accepts).toContain('{"name", "asset_tag", "quantity"}')
  expect(asks.agree.accepts).toContain('true')
  expect(asks.agree.accepts).not.toContain('false')
})

test('#316 form_guide gives the format and the teams of this installation, and no member', async () => {
  const { said, data } = await use('form_guide', {})
  expect(data.teams).toEqual(['chairs'])
  expect(said).toContain(GUIDE.trimEnd())
  expect(said).toContain('exactly as it stands here: `chairs`')
  expect(JSON.stringify(data)).not.toContain(KIM)
})

test('#316 check_form names the teams where one is wrong, and says why a case was refused (DX-6)', async () => {
  const { data } = await use('check_form', {
    form: 'loan',
    definition: EXAMPLE,
    cases: {
      ...EXAMPLE_CASES,
      cases: [{ name: 'refused somehow', data: { value: 'x' }, expect: { refused: true } }],
    },
  })
  expect(data.warnings).toMatchObject([
    { code: 'unknown-team', message: expect.stringContaining('the teams are chairs') },
  ])
  expect(data.cases).toMatchObject([
    { holds: true, refusedBecause: expect.stringContaining('value must be a number') },
  ])
})

test('#316 save_form_draft runs the cases that come along and says where they are kept (DX-6)', async () => {
  const definitionToSave = JSON.parse(JSON.stringify(definition))
  const cases = {
    people: { ana: {} },
    teams: { chairs: ['ben'] },
    starter: 'ana',
    data: { value: 900, off_campus: 'no', agree: true, keeper: 'ben' },
    cases: [
      { name: 'small', expect: { route: ['request', 'desk'] } },
      { name: 'wrong', expect: { route: ['request', 'chair', 'desk'] } },
    ],
  }
  const { said, data } = await use('save_form_draft', {
    form: 'loan',
    definition: definitionToSave,
    basedOn: 'h1',
    cases,
  })
  expect(data.cases).toMatchObject({ file: 'loan.cases.json', hold: 1, fail: ['wrong'] })
  expect(said).toContain('loan.cases.json')
  expect(said).toContain('does not keep')
})

test('#316 a search for a form that finds nothing names the forms that there are', async () => {
  const { said, data } = await use('find_forms', { query: 'borrow a projector' })
  expect(data).toMatchObject({ forms: [], total: 0 })
  expect(said).toContain('No form fits all of these words')
  expect(said).toContain('"Loan" (loan)')
})

test('#316 a new form is saved without words about a step that nobody made, and with its warnings', async () => {
  const saved = await use('save_form_draft', { form: 'fresh', definition: EXAMPLE })
  expect(saved.data.changed).toEqual(['the whole form: the draft was empty before'])
  expect(saved.said).toContain('The draft of fresh is saved.')
  // Its team does not exist, and nobody would get the request.
  expect(saved.said).toContain('there is no team equipment-desk here')
})
