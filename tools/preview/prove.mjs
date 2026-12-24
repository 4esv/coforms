// Prove the browser edition without a browser: the built worker runs under
// worker_threads, and the built interface runs in two jsdom windows, one for
// each person, joined by the message protocol that the page uses.
//
//   node tools/preview/prove.mjs <built folder> <folder with jsdom and fake-indexeddb installed>
//
// It signs in two people, builds and publishes a flow, starts it, approves it
// as the other person and reads the tracker, and it checks that a change of one
// side reaches the other side's open page over the realtime channel. A second
// request goes back to its starter. Then a new worker opens what the first one
// saved, as a reload does, and one of a build with another schema refuses it.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

const [site, jsdomRoot] = process.argv.slice(2).map((each) => resolve(each))
const { JSDOM, VirtualConsole } = createRequire(join(jsdomRoot, 'package.json'))('jsdom')
const here = dirname(fileURLToPath(import.meta.url))
const file = (name) => {
  const bytes = readFileSync(join(site, name))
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

/** Start the server on what an earlier one left in the storage. */
async function serve(held, boot = {}) {
  await worker?.terminate()
  heard = []
  worker = new Worker(join(here, 'node-worker.mjs'), {
    workerData: {
      script: join(site, 'server.js'),
      storage: { from: join(jsdomRoot, 'package.json'), held },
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
  })
  worker.postMessage({
    message: { type: 'boot', build: 'proof', control: 'proof', at, ...boot },
  })
  for (const [name, from] of Object.entries({
    postgres: 'postgres.wasm',
    data: 'postgres-files.wasm',
    snapshot: 'database.wasm',
  })) {
    worker.postMessage({ message: { type: 'part', name, bytes: file(from) } })
  }
  const answer = await hear((each) => ['ready', 'failed', 'unusable'].includes(each.type))
  if (answer.type === 'failed') throw new Error(answer.error)
  return answer
}

const { people } = await serve()
const say = (text) => console.log(`${String(Date.now() - began).padStart(6)} ms  ${text}`)
say(`the server is ready with ${people.length} people`)

/** Open one device as the page does: an iframe, a port and a start message. */
async function open(id, principal, url = '/') {
  const console_ = new VirtualConsole()
  console_.on('jsdomError', (error) => {
    if (!/not implemented/i.test(error.message)) console.error(`${id}:`, error.message, error.cause)
  })
  for (const kind of ['error', 'warn']) console_.on(kind, (...parts) => console.error(id, ...parts))
  const dom = new JSDOM(
    readFileSync(join(site, 'app.html'), 'utf8').replace(/<script.*<\/script>/, ''),
    {
      url: 'https://page.example/app.html',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      virtualConsole: console_,
    }
  )
  const { window } = dom
  for (const name of [
    'Request',
    'Response',
    'Headers',
    'TextEncoder',
    'TextDecoder',
    'matchMedia',
    'structuredClone',
  ]) {
    if (window[name] === undefined) window[name] = globalThis[name]
  }
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  Object.defineProperty(window.crypto, 'subtle', {
    value: globalThis.crypto.subtle,
    configurable: true,
  })
  const device = { window, url, person: undefined }
  window.postMessage = (message) => {
    if (message.type === 'url') device.url = message.url
    if (message.type === 'person') device.person = message.id
    if (message.type === 'signed-out') device.signedOut = message.returnTo
    if (message.type === 'file') device.file = message
    if (message.type !== 'hello') return
    const { port1, port2 } = new MessageChannel()
    worker.postMessage({ message: { type: 'device', id }, port: port1 }, [port1])
    const event = new window.MessageEvent('message', {
      data: { type: 'start', url, ahead: 0, principal },
      source: window,
    })
    Object.defineProperty(event, 'ports', { value: [port2] })
    setTimeout(() => window.dispatchEvent(event))
  }
  window.eval(readFileSync(join(site, 'device.js'), 'utf8'))
  return device
}

/** Wait until something holds, or fail with what the page shows. */
async function until(device, what, check) {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    const found = await check(device.window.document)
    if (found) return found
    await new Promise((again) => setTimeout(again, 25))
  }
  throw new Error(
    `${what}\n${device.url}\n${device.window.document.body.textContent.slice(0, 1500)}`
  )
}

/** One signed-in person on the plain API, through the same port protocol as the interface. */
async function client(id, principal) {
  const { port1, port2 } = new MessageChannel()
  worker.postMessage({ message: { type: 'device', id }, port: port1 }, [port1])
  const waiting = new Map()
  let next = 0
  port2.onmessage = ({ data }) => waiting.get(data.id)?.(data)
  let csrf
  const call = (method, url, body) =>
    new Promise((resolve, reject) => {
      next += 1
      waiting.set(next, (answer) => {
        if (answer.type === 'failed') return reject(new Error(answer.error))
        const text = new TextDecoder().decode(answer.body)
        const json = answer.headers.some(([, value]) => value.includes('json'))
        resolve({ status: answer.status, body: json ? JSON.parse(text) : text })
      })
      port2.postMessage({
        type: 'fetch',
        id: next,
        method,
        url,
        headers: [
          ['content-type', 'application/json'],
          ...(csrf === undefined ? [] : [['x-csrf-token', csrf]]),
        ],
        ...(body === undefined
          ? {}
          : { body: new TextEncoder().encode(JSON.stringify(body)).buffer }),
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
  return { call, ok, act, session: session.body }
}

/** Press the button that carries a text, once the page shows it. */
async function press(device, label) {
  const button = await until(device, `there is no button ${label}`, (page) =>
    [...page.querySelectorAll('button')].find((each) => label.test(each.textContent.trim()))
  )
  button.click()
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
        fields: [{ key: 'reason', control: 'text', label: 'Reason', required: true }],
        editable: ['reason'],
      },
      { key: 'approval', targets: [{ user: approver.id }], outcomes: ['approve', 'send_back'] },
    ],
  }
  // The builder of the owner is open while the draft changes.
  const editor = await open('left', owner.id, `/?flow=${slug}&builder=1`)
  await until(editor, 'the builder did not open', (page) => page.body.textContent.length > 200)
  const mentions = (page) =>
    /approval/.test(page.body.textContent) ||
    [...page.querySelectorAll('input, textarea')].some((each) => /approval/.test(each.value))
  assert.ok(!mentions(editor.window.document), 'the new step is there before it is added')
  const written = await builder.ok('PUT', `/api/v1/flows/${slug}/draft`, {
    version: draft.version,
    baseHash: draft.draftHash,
    definition,
  })
  await until(editor, 'the builder did not show the change of another device', mentions)
  say('an edit of the draft crossed live to the open builder')
  await builder.ok('POST', `/api/v1/flows/${slug}/publish`, { version: written.version })
  // Whoever holds org.grants lets the approver read the flow and decide the step.
  const granters = [builder]
  for (const person of people) granters.push(await client(`grant-${person.id}`, person.id))
  for (const [resource, scopes] of [
    [`flow:${slug}`, ['flow.read']],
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
  await builder.act('instance.submitted@1', { instanceId, version: 0, values: {} })
  say('the flow is published, started and submitted')

  // The owner watches the tracker while the approver acts on another device.
  const watcher = await open('left', owner.id, `/?flow=${slug}&instance=${instanceId}`)
  await until(watcher, 'the tracker did not open', (page) =>
    /approval/i.test(page.body.textContent)
  )
  const before = watcher.window.document.body.textContent
  const right = await open('right', approver.id, `/?flow=${slug}&instance=${instanceId}`)
  await until(watcher, 'the page does not show the other person', (page) =>
    page.body.textContent.includes(approver.displayName)
  )
  say('both people have the submission open and see each other')
  await press(right, /^(claim|take)/i)
  await press(right, /^approve/i)
  await until(watcher, 'the approval did not cross live to the tracker', (page) => {
    const now = page.body.textContent
    return now !== before && /approve|done|finished/i.test(now)
  })
  say('the approval crossed live to the tracker of the other person')
  const pdf = await builder.call('GET', `/api/v1/instances/${instanceId}/pdf`)
  assert.equal(pdf.status, 200)
  assert.ok(pdf.body.startsWith('%PDF-'))
  await until(watcher, 'no mail', () => mails.some((mail) => mail.text.includes(instanceId)))
  say(`the PDF renders, and ${mails.length} messages are in the Mail tab`)

  // A second request goes back to its starter, with the reason.
  const returned = crypto.randomUUID()
  await builder.act('instance.started@1', {
    flow: slug,
    instanceId: returned,
    values: { reason: 'Later' },
  })
  await builder.act('instance.submitted@1', { instanceId: returned, version: 0, values: {} })
  const refuser = await open('right', approver.id, `/?flow=${slug}&instance=${returned}`)
  // Sending back also claims, so it takes one press.
  await press(refuser, /^send back/i)
  const reason = await until(refuser, 'nothing asks for the reason', (page) =>
    page.querySelector('[data-send-back-comment]')
  )
  reason.value = 'Name the week, please.'
  refuser.window.document.querySelector('[data-send-back]').click()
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

/** Close the page and open it again: the work is there, and its clock did not move. */
async function proveSaved(builder, owner, instances, stands) {
  const states = await Promise.all(instances.map((id) => stands(builder, id)))
  const page = { screens: [{ person: owner.id, url: '/?forms=1' }] }
  heard = []
  worker.postMessage({ message: { type: 'clock', ahead: 86_400_000 } })
  worker.postMessage({ message: { type: 'keep', page, now: true } })
  await hear((each) => each.type === 'keeping' && each.state === 'saved')
  worker.postMessage({ message: { type: 'storage' } })
  const { held } = await hear((each) => each.type === 'storage')
  const bytes = held.pages.reduce((sum, [, page]) => sum + page.length, 0)
  say(
    `the storage holds ${held.pages.length} pages, ${(bytes / 1e6).toFixed(1)} MB, and the snapshot`
  )

  const ready = await serve(held, { build: 'a later build' })
  assert.equal(ready.type, 'ready')
  assert.deepEqual(ready.saved, { build: 'proof', page })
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

/** Send the worker a message, as the page does. */
const tell = (message) => worker.postMessage({ message })

export { client, hear, mails, open, people, say, serve, tell, until }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await prove()
  process.exit(0)
}
