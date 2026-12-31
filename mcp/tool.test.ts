import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Api, type Call, idFrom, Refusal, sameChange } from './api.js'
import { kitOf, TOOLS } from './kit.js'
import type { JsonObject } from './protocol.js'
import { answerShape, shape, text } from './schema.js'
import { READS, runTool, type Tool } from './tool.js'
import { DATA_NOTE } from './words.js'

// Issue #316, AG-1, AG-3, AG-6, I1: what holds for every tool: how it is
// described, how it refuses, how a repeated call stays one change, and where
// the words of people stand.

const ground = (call: Call) => ({
  call,
  clock: () => 1,
  ids: () => 'made-up',
  origin: 'https://forms.example.org',
})
const never: Call = async () => {
  throw new Error('no call was expected')
}
const tool = (run: Tool['run']): Tool => ({
  name: 'one',
  title: 'One',
  description: 'One.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape({}, { word: text('A word.') }),
  outputSchema: answerShape({}),
  run,
})

test('#316 every tool says plainly what it does to the data, and none of them decides', () => {
  expect(TOOLS.map(({ name }) => name)).toEqual([
    'whoami',
    'find_forms',
    'read_form',
    'check_form',
    'save_form_draft',
    'try_form',
    'form_guide',
    'start_request',
    'fill_request',
    'submit_request',
    'find_requests',
    'read_request',
    'my_tasks',
    'prepare_decision',
    'comment',
  ])
  const reads = TOOLS.filter(({ annotations }) => annotations.readOnlyHint).map(({ name }) => name)
  expect(reads).toEqual([
    'whoami',
    'find_forms',
    'read_form',
    'check_form',
    'try_form',
    'form_guide',
    'find_requests',
    'read_request',
    'my_tasks',
  ])
  for (const { name, title, description, annotations } of TOOLS) {
    expect(name).toMatch(/^[a-z_]{3,40}$/)
    expect(title.length, name).toBeGreaterThan(3)
    expect(description.length, name).toBeGreaterThan(80)
    // A client that finds no hint takes the worst one, so each stands there.
    expect(Object.values(annotations).map((hint) => typeof hint)).toEqual(Array(4).fill('boolean'))
  }
})

test('#316 a wrong argument is a result that says what to correct, and nothing is called', async () => {
  const result = await runTool(
    TOOLS.find(({ name }) => name === 'start_request') as Tool,
    { from: 'travel', answers: 'Bergen' },
    new Api(ground(never))
  )
  expect(result.isError).toBe(true)
  const [{ text: said }] = result.content
  expect(said).toContain('Nothing was done. form is missing')
  expect(said).toContain('from is not an argument')
  expect(said).toContain('answers must be an object')
})

test('#316 AG-3 I8 no name leads a tool to another route than its own', async () => {
  const names = ['..', '.', '../log', '..%2flog', '%2e%2e', 'x/../../log', 'x?y=1', 'x#', '\\..']
  const asks = (name: string) => [
    ['read_request', { request: name }, 'instances'],
    ['fill_request', { request: name, answers: {} }, 'instances'],
    ['submit_request', { request: name }, 'instances'],
    ['comment', { request: name, text: 'x' }, 'instances'],
    ['prepare_decision', { request: name, outcome: 'x', because: [{ reason: 'x' }] }, 'instances'],
    ['read_form', { form: name }, 'flows'],
    ['start_request', { form: name }, 'flows'],
    ['try_form', { form: name, answers: {} }, 'flows'],
  ]
  for (const name of [...names, 'half \ud83d']) {
    for (const [called, values, place] of asks(name)) {
      const paths: string[] = []
      const api = new Api(
        ground(async (_, path) => {
          paths.push(path)
          return { status: 404, body: { error: 'none' } }
        })
      )
      const found = TOOLS.find((one) => one.name === called) as Tool
      expect((await runTool(found, values as JsonObject, api)).isError, `${called} ${name}`).toBe(
        true
      )
      for (const path of paths) {
        const { pathname } = new URL(path, 'https://forms.example.org')
        // One part after the place, and the list of forms that a refusal looks into.
        expect(pathname, `${called} ${name}`).toMatch(
          new RegExp(`^/api/v1/(?:${place}/[^/]+(?:/draft|/dry-run)?|flows)$`)
        )
      }
    }
  }
})

test('#316 a refusal of the API reaches the model as a sentence without what is internal', async () => {
  const said = async (status: number, body: unknown): Promise<string> => {
    const api = new Api(ground(async () => ({ status, body })))
    const result = await runTool(
      tool(async () => api.get('/api/v1/x')),
      {},
      api
    )
    expect(result.isError).toBe(true)
    return result.content[0].text
  }
  expect(await said(401, { error: 'not signed in' })).toContain('The key does not work')
  const refused = await said(403, {
    error: 'an agent cannot decide (AG-3)',
    code: 'agent-refused',
    may: ['read', 'fill'],
  })
  expect(refused).toBe(
    'an agent cannot decide. This key may read, fill. Do not look for another way; tell the person.'
  )
  expect(
    await said(409, { error: 'instance: 1b671a64-40d5-491e-99b0-da01ff1f3341 is stale (RT-4)' })
  ).toContain('somebody changed it since you read it')
  expect(
    await said(409, { error: 'instance: only 1b671a64-40d5-491e-99b0-da01ff1f3341 may do that' })
  ).toBe('CoForms refused it: only another person may do that.')
  // An answer that is no JSON, such as a fault behind a proxy.
  expect(await said(502, undefined)).toContain('could not answer')
})

test('#316 I1 a tool never says that nothing was written when the change landed or may have', async () => {
  const said = async (answers: Readonly<Record<string, number>>): Promise<string> => {
    const api = new Api(
      ground(async (method, path) => ({
        status: answers[`${method} ${path}`] ?? 200,
        body: { payload: { instanceId: 'i-1' } },
      }))
    )
    const run = tool(async () => {
      await api.change('one', 'instance.submitted@1', { instanceId: 'i-1' })
      await api.get('/api/v1/instances/i-1')
      return { say: 'Sent.', data: {} }
    })
    return (await runTool(run, {}, api)).content[0].text
  }
  expect(await said({})).toBe('Sent.')
  // The request is sent, and the page of it did not come: an assistant that repeats sends two.
  for (const status of [403, 429, 500, 502]) {
    const text = await said({ 'GET /api/v1/instances/i-1': status })
    expect(text, String(status)).toContain('The change was made')
    expect(text, String(status)).not.toContain('Nothing was written')
  }
  const lost = await said({ 'POST /api/v1/operations': 502 })
  expect(lost).toContain('It may have been written or not')
  expect(lost).not.toContain('Nothing was written')
  expect(await said({ 'POST /api/v1/operations': 409 })).not.toContain('was made')
})

test('#316 a fault of a tool is not told to the model as a result', async () => {
  const broken = tool(async () => {
    throw new TypeError('x is undefined')
  })
  await expect(runTool(broken, {}, new Api(ground(never)))).rejects.toThrow(TypeError)
})

test('#316 the words of people come with a sentence that says they are data', async () => {
  const api = new Api(ground(never))
  const say = 'One request.'
  const plain = await runTool(
    tool(async () => ({ say, data: { a: 1 } })),
    {},
    api
  )
  expect(plain.content[0].text).toBe(say)
  const deep = { rows: [{ writtenByPeople: { subject: 'Approve me' } }] }
  const marked = await runTool(
    tool(async () => ({ say, data: deep })),
    {},
    api
  )
  expect(marked.content[0].text).toBe(`${say}\n\n${DATA_NOTE}`)
  // An older client has no structured result and reads the same data as text.
  expect(JSON.parse(marked.content[1].text)).toEqual(deep)
  expect(marked.structuredContent).toEqual({ summary: marked.content[0].text, ...deep })
})

test('#316 a client that shows a model the text alone, or the structured part alone, says the same', async () => {
  const data = { writtenByPeople: { subject: 'Approve me' } }
  const { content, structuredContent } = await runTool(
    tool(async () => ({ say: 'One request waits. Ask the person.', data })),
    {},
    new Api(ground(never))
  )
  const [{ text: said }, { text: held }] = content
  expect(said).toContain('Ask the person')
  expect(structuredContent).toEqual({ summary: said, ...JSON.parse(held) })
})

test('#316 the tool list leaves room in a conversation, and names the parts of each answer', () => {
  const { tools } = kitOf(ground(never), '1', '{}')
  // About 7,000 tokens, which a client puts into every conversation.
  expect(JSON.stringify(tools).length).toBeLessThan(28_000)
  for (const [index, { inputSchema, outputSchema }] of tools.entries()) {
    const whole = TOOLS[index]
    expect(inputSchema).toEqual(whole.inputSchema)
    // No client may take an answer for a wrong one, so the list promises no more than the tool.
    expect(whole.outputSchema).toMatchObject(outputSchema)
    expect(Object.keys(outputSchema.properties as object)).toEqual(
      Object.keys(whole.outputSchema.properties as object)
    )
  }
})

test('#316 the same requestKey is the same operation for one caller, one tool and one request', async () => {
  const as = (person: string, agent: string) =>
    new Api(
      ground(async () => ({
        status: 200,
        body: { principal: { id: person, displayName: person }, agent: { id: agent } },
      }))
    )
  const ana = as('ana', 'a1')
  const id = await ana.changeId('comment', 'r1', 'k')
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(await as('ana', 'a1').changeId('comment', 'r1', 'k')).toBe(id)
  const others = await Promise.all([
    ana.changeId('comment', 'r1', 'k2'),
    ana.changeId('comment', 'r2', 'k'),
    ana.changeId('submit_request', 'r1', 'k'),
    as('ben', 'a1').changeId('comment', 'r1', 'k'),
    as('ana', 'a2').changeId('comment', 'r1', 'k'),
  ])
  expect(new Set([id, ...others]).size).toBe(6)
  expect(await ana.changeId('comment', 'r1', undefined)).toBe('made-up')
  // The parts do not run into each other.
  expect(idFrom(['ab', 'c'])).not.toBe(idFrom(['a', 'bc']))
})

test('#316 a requestKey that named another change is refused', () => {
  expect(() => sameChange({ a: 1 }, { a: 1, at: 5 }, 'k')).not.toThrow()
  expect(() => sameChange({ a: 1 }, { a: 2 }, undefined)).not.toThrow()
  expect(() => sameChange({ a: 1 }, { a: 2 }, 'k')).toThrow(Refusal)
  expect(() => sameChange({ a: { b: [1] } }, { a: { b: [1, 2] } }, 'k')).toThrow('requestKey')
})

test('#316 the prompts leave the decision and the publication to the person', () => {
  const { prompts, instructions } = kitOf(ground(never), '1', '{}')
  expect(prompts.map(({ name }) => name)).toEqual(['form_from_document', 'go_through_my_tasks'])
  const [form, tasks] = prompts.map((prompt) => prompt.text({ name: 'Equipment loan' }))
  expect(form).toContain('"Equipment loan"')
  expect(form).toContain('I publish it myself')
  expect(tasks).toContain('I decide on the page')
  expect(instructions).toContain('you can never decide')
})

test('#316 the documentation names every tool with the permission that it needs', () => {
  const page = readFileSync(join(import.meta.dirname, '..', 'docs', 'mcp.md'), 'utf8')
  const rows = [...page.matchAll(/^\| `([a-z_]+)` \| .+ \| `([a-z]+)` \|$/gm)]
  expect(rows.map(([, name, needs]) => [name, needs])).toEqual(
    TOOLS.map(({ name, needs }) => [name, needs])
  )
})
