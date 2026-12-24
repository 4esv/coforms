// The small parts of Node that the server calls at the edges, for the browser
// edition: the file reads of the migrations and of the version come from the
// files that the build embeds, a delay is a timer, and what a real installation
// does over the network (OpenID Connect, HTTP, WebSocket upgrades) is not here.

// @ts-expect-error: the build answers this module (tools/preview/build.mjs)
import embedded from 'virtual:files'

const files = embedded as Readonly<Record<string, string>>

/** The process that the server modules see. */
export const process = {
  env: {} as Record<string, string | undefined>,
  versions: {},
  platform: 'browser',
  stderr: { write: (line: string) => console.debug(line.trimEnd()) },
  stdout: { write: (line: string) => console.debug(line.trimEnd()) },
}

// node:fs
export function existsSync(path: string): boolean {
  return files[path] !== undefined
}
export function readFileSync(path: string): string {
  const text = files[path.replace(/\/+/g, '/')]
  if (text === undefined) throw new Error(`preview: no such file: ${path}`)
  return text
}
// node:zlib: the page brings no packed font, so nothing calls it (server/fonts.ts)
export function brotliDecompressSync(): never {
  throw new Error('preview: nothing is packed with Brotli here')
}

export function readdirSync(path: string): string[] {
  const root = path.endsWith('/') ? path : `${path}/`
  return Object.keys(files)
    .filter((file) => file.startsWith(root))
    .map((file) => file.slice(root.length))
}

// node:url and node:path
export function fileURLToPath(url: string | URL): string {
  return new URL(url).pathname
}
export function dirname(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}
export function join(...parts: string[]): string {
  return parts.join('/').replace(/\/+/g, '/')
}

// node:timers/promises
export function setTimeout(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

// node:util, for the JSON values that the server compares
export function isDeepStrictEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [one, other] = [a as Record<string, unknown>, b as Record<string, unknown>]
  const keys = Object.keys(one)
  return (
    keys.length === Object.keys(other).length &&
    keys.every((key) => Object.hasOwn(other, key) && isDeepStrictEqual(one[key], other[key]))
  )
}

/** What has no place in a page says so when it is called. */
export function unavailable(): never {
  throw new Error('preview: this call needs a server')
}
export { unavailable as chmodSync, unavailable as mkdirSync, unavailable as writeFileSync }

/** `static.ts`: the page brings the interface itself. */
export function mountInterface(): void {}

/** `sql.ts`: a page opens no connection to a database, so a SQL connector fails and says why. */
export async function runSql(): Promise<string> {
  return 'a page reaches no database'
}

/** `egress.ts`: a page has no network of its own to protect; a demo makes no connector call. */
export const DEMO_CALLS_NOTHING = 'a demo server calls no other system'
export class EgressRefused extends Error {}
export { unavailable as addressList, unavailable as isPrivateAddress, unavailable as send }
