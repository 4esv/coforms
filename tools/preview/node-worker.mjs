// Run the worker bundle of the browser edition under Node's worker_threads, for
// the tests and for the snapshot of the build. It gives the bundle the scope of
// a dedicated worker, and it hides the cookie headers as a browser does, so a
// test does not pass on what a page refuses.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInThisContext } from 'node:vm'
import { parentPort, workerData } from 'node:worker_threads'

// A proof names a folder with `fake-indexeddb` and what an earlier worker left
// in it. The message `storage` answers what this one holds.
const STORES = ['meta', 'pages', 'files']
const { storage } = workerData
const answered = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
if (storage !== undefined) {
  globalThis.indexedDB = createRequire(storage.from)('fake-indexeddb').indexedDB
  const request = indexedDB.open('coforms-preview', 1)
  request.onupgradeneeded = () => {
    for (const name of STORES) {
      const store = request.result.createObjectStore(name)
      for (const [key, value] of storage.held?.[name] ?? []) store.put(value, key)
    }
  }
  ;(await answered(request)).close()
}
async function heldStorage() {
  const database = await answered(indexedDB.open('coforms-preview', 1))
  const transaction = database.transaction(STORES)
  const read = STORES.map(async (name) => {
    const store = transaction.objectStore(name)
    const [keys, values] = await Promise.all([
      answered(store.getAllKeys()),
      answered(store.getAll()),
    ])
    return [name, keys.map((key, at) => [key, values[at]])]
  })
  const held = Object.fromEntries(await Promise.all(read))
  database.close()
  return held
}

const HIDDEN = { Request: ['cookie'], Response: ['set-cookie'] }
for (const [name, hidden] of Object.entries(HIDDEN)) {
  const Native = globalThis[name]
  globalThis[name] = class extends Native {
    constructor(...parts) {
      super(...parts)
      for (const each of hidden) this.headers.delete(each)
    }
  }
}

globalThis.self = globalThis
globalThis.WorkerGlobalScope = class {}
globalThis.importScripts = () => {}
globalThis.location = new URL('blob:https://page.example/b0a4d3c2')
globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer)
parentPort.on('message', ({ message, port }) => {
  if (message.type === 'storage') {
    void heldStorage().then((held) => parentPort.postMessage({ type: 'storage', held }))
    return
  }
  globalThis.onmessage?.({ data: message, ports: port === undefined ? [] : [port] })
})
const script = readFileSync(workerData.script, 'utf8')
// A page has none of these, and its policy may forbid eval.
for (const name of ['process', 'setImmediate', 'eval', 'Function']) {
  Object.defineProperty(globalThis, name, { value: undefined, configurable: true })
}
// The page brings every file, so the worker asks the network for nothing.
globalThis.fetch = () => {
  throw new Error('the worker of the browser edition called fetch')
}
runInThisContext(script, { filename: 'server.js' })
