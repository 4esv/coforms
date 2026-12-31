// Prove the browser edition without a browser: the built worker runs under
// worker_threads, and people act through the message protocol that the page uses.
// tools/preview/prove-page.mjs proves the page and the interface in Chromium.
//
//   node tools/preview/prove.mjs <built folder> <folder with fake-indexeddb installed>
//     [<folder of an earlier build>]
//
// Two people build and publish a flow, start a request, attach a file and read
// it back, and approve. A change of one person reaches the other one over the
// realtime channel. A second request goes back to its starter. Then a new worker
// opens what the first one saved, as a reload does, and one of a build with
// another schema refuses it. A workspace where somebody only looked around gives way
// to the examples of a newer build, and one with work in it stays. With the folder of
// an earlier build, that build saves the two workspaces.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { TASKS } from './tasks.ts'

const [site, tools, before] = process.argv.slice(2).map((each) => resolve(each))
const here = dirname(fileURLToPath(import.meta.url))
const file = (name, folder = site) => {
  const bytes = readFileSync(join(folder, name))
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}

const mails = []
const began = Date.now()
const at = began
let worker
let heard = []

/** Wait for a message of the worker that is not read yet. */
async function hear(check) {
  for (const end = Date.now() + 20_000; Date.now() < end; ) {
    const found = heard.findIndex(check)
    if (found >= 0) return heard.splice(0, found + 1).at(-1)
    await new Promise((again) => setTimeout(again, 20))
  }
  throw new Error('the worker did not answer')
}

/** The key of a build's snapshot, as the page has it. */
const examplesOf = (folder) =>
  `database-${createHash('sha256')
    .update(readFileSync(join(folder, 'database.wasm')))
    .digest('hex')
    .slice(0, 12)}`

/** Start the server on what an earlier one left in the storage. */
async function serve(held, boot = {}, folder = site) {
  await worker?.terminate()
  heard = []
  worker = new Worker(join(here, 'node-worker.mjs'), {
    workerData: {
      script: join(folder, 'server.js'),
      storage: { from: join(tools, 'package.json'), held },
    },
    stdout: true,
    stderr: true,
  })
  worker.on('error', (error) => {
    console.error('the worker failed', error)
    process.exit(1)
  })
  // The server prints the reason of a 500 as an error; its routine lines are left out.
  worker.stderr.on('data', (chunk) => {
    if (!String(chunk).startsWith('coforms worker: sent')) process.stderr.write(chunk)
  })
  worker.on('message', (message) => {
    heard.push(message)
    if (message.type === 'mail') mails.push(message.message)
    if (message.type === 'fonts') {
      worker.postMessage({
        message: { type: 'part', name: 'fonts', bytes: file('printed-fonts.wasm', folder) },
      })
    }
  })
  worker.postMessage({
    message: {
      type: 'boot',
      build: 'proof',
      control: 'proof',
      examples: examplesOf(folder),
      at,
      ...boot,
    },
  })
  for (const [name, from] of Object.entries({
    postgres: 'postgres.wasm',
    data: 'postgres-files.wasm',
    snapshot: 'database.wasm',
  })) {
    worker.postMessage({ message: { type: 'part', name, bytes: file(from, folder) } })
  }
  const answer = await hear((each) =>
    ['ready', 'failed', 'unusable', 'untouched'].includes(each.type)
  )
  if (answer.type === 'failed') throw new Error(answer.error)
  return answer
}

const { people } = await serve()
const say = (text) => console.log(`${String(Date.now() - began).padStart(6)} ms  ${text}`)
say(`the server is ready with ${people.length} people`)

/** One signed-in person on the plain API, through the same port protocol as the interface. */
async function client(id, principal) {
  const { port1, port2 } = new MessageChannel()
  worker.postMessage({ message: { type: 'device', id }, port: port1 }, [port1])
  const waiting = new Map()
  let next = 0
  const said = []
  port2.onmessage = ({ data }) => {
    if (data.type === 'message') said.push(JSON.parse(data.data))
    waiting.get(data.id)?.(data)
  }
  let csrf
  const call = (method, url, body) =>
    new Promise((resolve, reject) => {
      const raw = body instanceof ArrayBuffer
      next += 1
      waiting.set(next, (answer) => {
        if (answer.type === 'failed') return reject(new Error(answer.error))
        const text = new TextDecoder().decode(answer.body)
        const json = answer.headers.some(([, value]) => value.includes('json'))
        const bytes = answer.body
        resolve({ status: answer.status, body: json ? JSON.parse(text) : text, bytes })
      })
      port2.postMessage({
        type: 'fetch',
        id: next,
        method,
        url,
        headers: [
          ['content-type', raw ? 'application/octet-stream' : 'application/json'],
          ...(csrf === undefined ? [] : [['x-csrf-token', csrf]]),
        ],
        ...(body === undefined
          ? {}
          : { body: raw ? body.slice(0) : new TextEncoder().encode(JSON.stringify(body)).buffer }),
      })
    })
  const session = await call('POST', '/api/v1/auth/demo', { principal })
  assert.equal(session.status, 200, JSON.stringify(session.body))
  csrf = session.body.csrfToken
  const ok = async (method, url, body) => {
    const answer = await call(method, url, body)
    assert.ok(
      answer.status < 300,
      `${method} ${url}: ${answer.status} ${JSON.stringify(answer.body)}`
    )
    return answer.body
  }
  const act = (type, payload) =>
    ok('POST', '/api/v1/operations', {
      id: crypto.randomUUID(),
      type,
      at: Date.now(),
      actor: principal,
      payload,
    })
  /** Follow a request or a flow on the realtime channel; answers what it says. */
  const follow = (scope) => {
    next += 1
    const id = next
    waiting.set(id, ({ type }) => {
      if (type !== 'opened') return
      for (const data of [
        { type: 'hello', protocol: 1 },
        { type: 'subscribe', ...scope },
      ]) {
        port2.postMessage({ type: 'send', id, data: JSON.stringify(data) })
      }
    })
    port2.postMessage({ type: 'open', id })
    return said
  }
  return { call, ok, act, follow, session: session.body }
}

/** Wait until something holds. */
async function until(what, check) {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    const found = await check()
    if (found) return found
    await new Promise((again) => setTimeout(again, 25))
  }
  throw new Error(what)
}

/** Each task finds its work in a new workspace, and the page of it shows what the task says. */
async function proveTasks() {
  const pages = {}
  for (const { name, email, find } of TASKS) {
    const person = people.find((each) => each.email === email)
    const one = await client(`task-${name}`, person.id)
    pages[name] = await find((url) => one.ok('GET', url))
    assert.ok(pages[name], `the task ${name} finds nothing`)
    if (!pages[name].startsWith('/requests/') || name === 'submit') continue
    const view = await one.ok('GET', `/api/v1/instances/${pages[name].split('/').at(-1)}`)
    if (name === 'approve') assert.ok(view.prepared.length > 0, 'no agent prepared it')
    if (name === 'offices') assert.ok(view.myParts.length > 0, 'no office decides alone')
  }
  assert.notEqual(pages.approve, pages['stand-in'])
  say(`every task finds its work: ${Object.keys(pages).join(', ')}`)
}

async function prove() {
  // Find someone who may build a flow, and someone else to approve in it.
  const slug = 'proof-of-the-page'
  let owner
  let builder
  for (const person of people) {
    const each = await client(`api-${person.id}`, person.id)
    const made = await each.call('POST', '/api/v1/flows', { slug, title: 'Proof' })
    if (made.status === 201) {
      owner = person
      builder = each
      break
    }
  }
  assert.ok(owner, 'no demo person may create a flow')
  const approver = people.find((person) => person.id !== owner.id)
  say(`${owner.displayName} created the flow; ${approver.displayName} approves in it`)

  const draft = await builder.ok('GET', `/api/v1/flows/${slug}/draft`)
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'reason', control: 'text', label: 'Reason', required: true },
          { key: 'paper', control: 'file', label: 'Paper' },
        ],
        editable: ['reason', 'paper'],
      },
      {
        key: 'approval',
        targets: [{ user: approver.id }],
        outcomes: ['approve', 'send_back'],
      },
    ],
  }
  // The owner follows the flow on another device while the draft changes.
  const editor = await client('editor', owner.id)
  const drafts = editor.follow({ flow: slug })
  await until('the channel did not open', () => drafts.length > 0)
  const heardBefore = drafts.length
  const written = await builder.ok('PUT', `/api/v1/flows/${slug}/draft`, {
    version: draft.version,
    baseHash: draft.draftHash,
    definition,
  })
  await until('the change did not reach the other device', () =>
    drafts.slice(heardBefore).some((message) => message.type === 'changed')
  )
  say('an edit of the draft crossed live to another device')
  await builder.ok('POST', `/api/v1/flows/${slug}/publish`, { version: written.version })
  // Whoever holds org.grants lets the approver read the flow and decide the step.
  const granters = [builder]
  for (const person of people) granters.push(await client(`grant-${person.id}`, person.id))
  for (const [resource, scopes] of [
    [`flow:${slug}`, ['flow.read', 'instance.read']],
    [`flow:${slug}/step:approval`, ['step.outcome:approve', 'step.outcome:send_back']],
  ]) {
    let granted = false
    for (const each of granters) {
      granted ||= await each
        .act('config.grant.changed@1', { principal: approver.id, resource, scopes })
        .then(
          () => true,
          () => false
        )
    }
    assert.ok(granted, `nobody may grant ${scopes} on ${resource}`)
  }
  const instanceId = crypto.randomUUID()
  await builder.act('instance.started@1', { flow: slug, instanceId, values: { reason: 'Because' } })
  // More than the limit of a JSON body (server/guard.ts), and the same bytes come back.
  const paper = new Uint8Array(2_500_000).fill(32)
  paper.set(new TextEncoder().encode('%PDF-1.4\n'))
  const files = `/api/v1/instances/${instanceId}/files/paper`
  const value = await builder.ok('POST', `${files}?name=quotation.pdf`, paper.buffer)
  const { version } = await builder.ok('GET', `/api/v1/instances/${instanceId}`)
  await builder.act('instance.submitted@1', { instanceId, version, values: { paper: value } })
  // An address in an email names the request by its number, and the server reads it again by its id.
  const { items } = await builder.ok('GET', `/api/v1/instances?q=${instanceId}&limit=2`)
  const { number } = items.find((item) => item.id === instanceId)
  const named = await builder.ok('GET', `/api/v1/instances/${number}`)
  assert.equal(named.instanceId, instanceId)
  say('the flow is published, and a request with a file is submitted')

  const watcher = builder.follow({ instance: instanceId })
  await until('the tracker does not follow', () => watcher.length > 0)
  const decider = await client('decider', approver.id)
  const content = await decider.call('GET', files)
  assert.equal(content.status, 200)
  assert.deepEqual(Buffer.from(content.bytes), Buffer.from(paper))
  say('the approver opens the same bytes')
  const claimed = async (id) => {
    const view = await decider.ok('GET', `/api/v1/instances/${id}`)
    await decider.act('step.claimed@1', { instanceId: id, expectedVersion: view.version })
    return (await decider.ok('GET', `/api/v1/instances/${id}`)).version
  }
  const before = watcher.length
  await decider.act('step.completed@1', {
    instanceId,
    outcome: 'approve',
    values: {},
    version: await claimed(instanceId),
  })
  await until('the approval did not reach the tracker', () =>
    watcher.slice(before).some((message) => message.type === 'changed')
  )
  say('the approval crossed live to the other person')
  const pdf = await builder.call('GET', `/api/v1/instances/${instanceId}/pdf`)
  assert.equal(pdf.status, 200)
  assert.ok(pdf.body.startsWith('%PDF-'))
  assert.match(pdf.body, /Figtree/, 'the fonts of the PDF came when it was asked for')
  await until('no mail', () => mails.some((mail) => mail.text.includes('/requests/REQ-')))
  say(`the PDF renders, and ${mails.length} messages are in the outbox`)

  // A second request goes back to its starter, with the reason.
  const returned = crypto.randomUUID()
  await builder.act('instance.started@1', {
    flow: slug,
    instanceId: returned,
    values: { reason: 'Later' },
  })
  await builder.act('instance.submitted@1', { instanceId: returned, version: 0, values: {} })
  await decider.act('step.sent-back@1', {
    instanceId: returned,
    to: 'request',
    comment: 'Name the week.',
    version: await claimed(returned),
  })
  const stands = async (reader, id) => {
    const { status } = await reader.ok('GET', `/api/v1/instances/${id}`)
    return `${status.state} at ${status.currentStep ?? 'the end'}`
  }
  for (const end = Date.now() + 5_000; !/request/.test(await stands(builder, returned)); ) {
    assert.ok(Date.now() < end, `it did not go back: ${await stands(builder, returned)}`)
    await new Promise((again) => setTimeout(again, 50))
  }
  say(`a request went back to its starter: ${await stands(builder, returned)}`)

  await proveSaved(builder, owner, [instanceId, returned], stands)
}

/** Save the workspace with what the page keeps, and answer the storage. */
async function leave(page) {
  worker.postMessage({ message: { type: 'keep', page, now: true } })
  await hear((each) => each.type === 'keeping' && each.state === 'saved')
  worker.postMessage({ message: { type: 'storage' } })
  return (await hear((each) => each.type === 'storage')).held
}

/** Close the page and open it again: the work is there, and its clock did not move. */
async function proveSaved(builder, owner, instances, stands) {
  const states = await Promise.all(instances.map((id) => stands(builder, id)))
  const page = { screens: [{ person: owner.id, url: '/forms' }] }
  heard = []
  worker.postMessage({ message: { type: 'clock', ahead: 86_400_000 } })
  const held = await leave(page)
  const bytes = held.pages.reduce((sum, [, page]) => sum + page.length, 0)
  say(
    `the storage holds ${held.pages.length} pages, ${(bytes / 1e6).toFixed(1)} MB, and the snapshot`
  )

  const ready = await serve(held, { build: 'a later build' })
  assert.equal(ready.type, 'ready')
  assert.deepEqual(ready.saved, { build: 'proof', page, earlier: false })
  assert.ok(Math.abs(ready.ahead - 86_400_000) < 60_000, `the clock is ${ready.ahead} ms ahead`)
  const reader = await client('after', owner.id)
  assert.deepEqual(await Promise.all(instances.map((id) => stands(reader, id))), states)
  await reader
    .ok('PUT', '/api/v1/flows/proof-of-the-page/draft', {
      ...(await reader.ok('GET', '/api/v1/flows/proof-of-the-page/draft').then((draft) => ({
        version: draft.version,
        baseHash: draft.draftHash,
        definition: { ...draft.definition, description: 'After the reload' },
      }))),
    })
    .catch((error) => assert.ok(!/50\d/.test(error.message), error.message))
  say('a new worker opened the saved demo, and every request stands where it stood')

  // A build whose migration has another text must not run on this schema.
  const other = structuredClone(held)
  const record = other.meta.find(([key]) => key === 'record')[1]
  record.migrations = { ...record.migrations, '0099_other.sql': 'x' }
  const refused = await serve(other)
  assert.equal(refused.type, 'unusable')
  const fresh = await serve(other, { fresh: true })
  assert.equal(fresh.saved, undefined)
  say(`a build that cannot open it says so (${refused.reason}) and starts over`)
}

/**
 * A build with other examples opens a workspace of an earlier one. Who only signed in and
 * read gets the new examples, also after the reminders of a day; who wrote keeps everything.
 */
async function proveUpdated() {
  const old = before ?? site
  const newer = { build: 'a later build' }
  // The same build stands in for a newer one when no earlier one is named.
  if (before === undefined) newer.examples = 'database-of-a-later-build'
  const { people } = await serve(undefined, {}, old)
  const diane = people.find((person) => person.displayName === 'Diane Kaplan')
  const page = { screens: [{ person: diane.id, url: '/' }] }
  const reader = await client('reader', diane.id)
  const { items } = await reader.ok('GET', '/api/v1/inbox/requests?tab=assigned&limit=200')
  const [{ id }] = items
  for (const part of ['', '/timeline', '/comments']) {
    await reader.ok('GET', `/api/v1/instances/${id}${part}`)
  }
  await reader.ok('POST', '/api/v1/notifications/read', { through: 1_000_000 })
  heard = []
  worker.postMessage({ message: { type: 'clock', ahead: 86_400_000 } })
  await until('no reminder came', () => heard.some((each) => each.type === 'mail'))
  const looked = await leave(page)

  assert.equal((await serve(looked, newer)).type, 'untouched')
  const fresh = await serve(looked, { ...newer, fresh: true })
  assert.equal(fresh.saved, undefined)
  say('who only looked around gets the examples of a newer build')

  // One comment on that same workspace is work. The build that saved it opens it as it is.
  await serve(structuredClone(looked), {}, old)
  const writer = await client('writer', diane.id)
  await writer.act('comment.added@1', { instanceId: id, text: 'From the earlier build' })
  const wrote = await leave(page)
  const ready = await serve(wrote, newer)
  assert.equal(ready.type, 'ready', ready.reason)
  assert.deepEqual(ready.saved, { build: 'proof', page, earlier: true })
  const later = await client('later', diane.id)
  const comments = await later.call('GET', `/api/v1/instances/${id}/comments`)
  assert.match(JSON.stringify(comments.body), /From the earlier build/)
  // The newer build saved it, so its next start says nothing about an update.
  const again = await serve(await leave(page), newer)
  assert.deepEqual(again.saved, { build: 'a later build', page, earlier: false })
  say('who wrote one comment keeps the workspace, and hears of the new examples once')
}

/** Send the worker a message, as the page does. */
const tell = (message) => worker.postMessage({ message })

export { client, hear, mails, people, say, serve, tell, until }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await proveTasks()
  await prove()
  await proveUpdated()
  process.exit(0)
}
