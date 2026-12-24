// What the build asks the server of the browser edition once, so that the first
// screen of a new workspace needs no server: its people, the answers behind the
// inbox of one person, and the latest email (page/host.ts, frame.ts).

/** Whose inbox a new workspace opens. */
const FIRST = 'diane.kaplan@example.org'
/** How many of the latest emails the outbox starts with. */
const MAILS = 60

/** The requests at the top of the inbox that open without the server too. */
const OPEN = 4

/** Read what the inbox of this person reads. `prove-page.mjs` fails when an address is missing. */
async function readInbox(read) {
  const api = '/api/v1'
  await read(`${api}/session`)
  await read(`${api}/flows`)
  await read(`${api}/notifications?unread=1&limit=100`)
  await read(`${api}/notifications?limit=20`)
  await read(`${api}/instances?state=draft&starter=me&limit=1`)
  const inbox = `${api}/inbox/requests?limit=200`
  const assigned = await read(inbox.replace('?', '?tab=assigned&'))
  await read(inbox.replace('?', '?tab=started&'))
  for (const { id } of assigned.items.slice(0, OPEN)) {
    const one = `${api}/instances/${id}`
    await read(one)
    await read(`${one}/timeline`)
    await read(`${one}/mail`)
    await read(`${one}/comments`)
    await read(`${api}/log?instance=${id}&after=0`)
    const { items } = await read(`${api}/instances?q=${id}&limit=2`)
    const row = items.find((item) => item.id === id)
    if (row !== undefined) await read(`${api}/flows/${row.flowSlug}?version=${row.version}`)
  }
}

/** Ask a worker that made the demo database. `heard` gives it the next message of a type. */
export async function record(worker, ready, heard) {
  const person = ready.people.find((each) => each.email === FIRST)
  const { port1, port2 } = new MessageChannel()
  worker.postMessage({ message: { type: 'device', id: 'record' }, port: port1 }, [port1])
  const waiting = new Map()
  let next = 0
  port2.onmessage = ({ data }) => waiting.get(data.id)?.(data)
  const call = (method, url, body) =>
    new Promise((resolve, reject) => {
      next += 1
      waiting.set(next, (answer) => {
        if (answer.type !== 'response' || answer.status !== 200) {
          return reject(new Error(`preview: ${url} answers ${answer.status ?? answer.error}`))
        }
        resolve(new TextDecoder().decode(answer.body))
      })
      port2.postMessage({
        type: 'fetch',
        id: next,
        method,
        url,
        headers: [['content-type', 'application/json']],
        ...(body === undefined
          ? {}
          : { body: new TextEncoder().encode(JSON.stringify(body)).buffer }),
      })
    })
  await call('POST', '/api/v1/auth/demo', { principal: person.id })
  const recorded = {}
  const read = async (url) => {
    recorded[url] ??= await call('GET', url)
    return JSON.parse(recorded[url])
  }
  await readInbox(read)
  port2.close()
  return { people: ready.people, person: person.id, recorded, mails: await history(worker, heard) }
}

async function history(worker, heard) {
  const mails = []
  const hear = ({ type, message }) => {
    if (type === 'mail') mails.push(message)
  }
  worker.on('message', hear)
  worker.postMessage({ message: { type: 'history', count: MAILS } })
  const { at } = await heard('history')
  if (at.length !== mails.length) {
    throw new Error(`preview: ${mails.length} emails of ${at.length} came`)
  }
  return mails.map((message, index) => ({ at: at[index], message })).reverse()
}
