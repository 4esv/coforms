// The browser edition: the files that the worker starts from. Each one comes
// from the storage of an earlier visit or from the network, and goes on as soon
// as it is there, so PostgreSQL compiles while the rest arrives.

import { keepFiles, readFile } from './saved.js'

/** One file of the site: `key` names its content, `packed` says that it is base64 text. */
export type SiteFile = {
  readonly name: string
  readonly bytes: number
  readonly packed: boolean
  readonly key: string
}

export type SiteName = 'first' | 'server' | 'postgres' | 'data' | 'snapshot' | 'fonts'

/** What this visit read, until the storage has it. */
const held = new Map<string, ArrayBuffer>()

const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1)

/** How much has arrived, in words, with the time that is left when that is long. */
export function arrivalText(done: number, total: number, elapsedMs: number): string {
  const text = `Downloading, ${megabytes(done)} of ${megabytes(total)} MB`
  if (elapsedMs < 2_000 || done === 0) return text
  const left = Math.round(((elapsedMs / done) * (total - done)) / 1000)
  return left < 4 ? text : `${text}, about ${left} seconds left`
}

async function overNetwork(file: SiteFile, arrived: (bytes: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(new URL(file.name, document.baseURI))
  if (!response.ok) throw new Error(`${file.name}: ${response.status}`)
  const parts: Uint8Array[] = []
  const reader = response.body?.getReader()
  if (reader === undefined) parts.push(new Uint8Array(await response.arrayBuffer()))
  else {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      arrived(value.length)
    }
  }
  const bytes = await new Blob(parts as BlobPart[]).arrayBuffer()
  if (!file.packed) return bytes
  // A host that serves only text gets the binary files as base64.
  const text = atob(new TextDecoder().decode(bytes))
  return Uint8Array.from(text, (char) => char.charCodeAt(0)).buffer
}

/** Read some files; `part` gets each one, and `say` the text and the share that arrived. */
export async function download(
  storage: IDBDatabase | undefined,
  files: Readonly<Partial<Record<SiteName, SiteFile>>>,
  part: (name: SiteName, bytes: ArrayBuffer) => void,
  say: (text: string, share: number) => void
): Promise<void> {
  const entries = Object.entries(files) as [SiteName, SiteFile][]
  const missing: typeof entries = []
  await Promise.all(
    entries.map(async (entry) => {
      const [name, file] = entry
      const known =
        held.get(file.key) ??
        (storage && (await readFile(storage, file.key).catch(() => undefined)))
      if (known === undefined) missing.push(entry)
      else {
        held.set(file.key, known)
        part(name, known)
      }
    })
  )
  const total = missing.reduce((sum, [, file]) => sum + file.bytes, 0)
  const began = Date.now()
  let done = 0
  await Promise.all(
    missing.map(async ([name, file]) => {
      let own = 0
      const arrived = (bytes: number): void => {
        own += bytes
        done += bytes
        say(arrivalText(done, total, Date.now() - began), done / total)
      }
      // A phone that changes its network loses a request, so ask once more.
      const bytes = await overNetwork(file, arrived).catch(() => {
        done -= own
        own = 0
        return overNetwork(file, arrived)
      })
      held.set(file.key, bytes)
      part(name, bytes)
    })
  )
}

/** Put what was read into the storage and let go of it; without storage it stays for a new start. */
export async function settle(
  storage: IDBDatabase | undefined,
  site: Readonly<Record<SiteName, SiteFile>>
): Promise<void> {
  if (storage === undefined || held.size === 0) return
  try {
    await keepFiles(storage, held, new Set(Object.values(site).map((file) => file.key)))
    held.clear()
  } catch {
    // The storage is full: the browser's own cache may still have them.
  }
}
