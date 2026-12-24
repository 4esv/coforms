// ID-7, ADR 0024: how often one client may write and try the demo key. A demo
// on a public address has strangers in front of it. A normal installation sets
// no limit, because each of its writes has a person behind it.
//
// The count is in memory: one process serves the demo, and a restart that
// forgives everyone costs nothing.

import type { Context, Hono } from 'hono'
import type { LimitsConfig } from './config.js'
import { addressList, isPrivateAddress } from './egress.js'

const MINUTE_MS = 60_000

/** How many clients are counted apart. Beyond this, the ones that are not full share one count. */
const MAX_CLIENTS = 10_000

type Bucket = { left: number; at: number }

/** One limit: so many in a minute, and the time that gives one back. */
export type Limiter = {
  /** The seconds until the client may go on, or 0 when it may go on now. */
  readonly wait: (client: string) => number
  /** Count one, and answer the seconds to wait when it is one too many. */
  readonly take: (client: string) => number
}

/** A limit for each client and one for all of them. Zero sets no limit. */
export function createLimiter(
  perClient: number,
  total: number,
  clock: () => number = Date.now
): Limiter {
  const clients = new Map<string, Bucket>()
  const everyone: Bucket = { left: total, at: clock() }

  /** Give back what the passed time is worth. */
  const refill = (bucket: Bucket, size: number): Bucket => {
    const now = clock()
    bucket.left = Math.min(size, bucket.left + ((now - bucket.at) * size) / MINUTE_MS)
    bucket.at = now
    return bucket
  }
  const bucketOf = (client: string): Bucket => {
    const held = clients.get(client)
    if (held !== undefined) return held
    if (clients.size >= MAX_CLIENTS) {
      for (const [name, bucket] of clients) {
        if (refill(bucket, perClient).left >= perClient) clients.delete(name)
      }
    }
    const name = clients.size >= MAX_CLIENTS ? '' : client
    const bucket = clients.get(name) ?? { left: perClient, at: clock() }
    clients.set(name, bucket)
    return bucket
  }
  const secondsFor = (bucket: Bucket, size: number): number =>
    size === 0 || refill(bucket, size).left >= 1
      ? 0
      : Math.ceil(((1 - bucket.left) * MINUTE_MS) / size / 1000)
  const wait = (client: string): number =>
    perClient === 0 && total === 0
      ? 0
      : Math.max(
          perClient === 0 ? 0 : secondsFor(bucketOf(client), perClient),
          secondsFor(everyone, total)
        )
  return {
    wait,
    take: (client) => {
      const seconds = wait(client)
      // A refused client takes nothing from the others.
      if (seconds > 0) return seconds
      if (perClient !== 0) bucketOf(client).left -= 1
      if (total !== 0) everyone.left -= 1
      return 0
    },
  }
}

/**
 * The address of the client, for the count only. `X-Forwarded-For` is read
 * from a trusted proxy alone, from the right: its last entry is what the proxy
 * saw, and everything left of an address that is not trusted is a claim.
 */
export function clientAddress(
  peer: string | undefined,
  forwarded: string | undefined,
  trusts: (address: string) => boolean
): string {
  let client = plain(peer ?? '')
  if (client === '' || !trusts(client)) return group(client)
  for (const entry of (forwarded ?? '').split(',').reverse()) {
    const address = plain(entry.trim())
    if (address === '') break
    client = address
    if (!trusts(address)) break
  }
  return group(client)
}

/** An address without a port, brackets or the IPv4 mapping. */
function plain(address: string): string {
  return address
    .replace(/^\[(.*)\](:\d+)?$/, '$1')
    .replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1')
    .replace(/^::ffff:(?=\d+\.)/i, '')
}

/** One home or office holds a whole IPv6 /64, so its addresses count as one. */
function group(address: string): string {
  if (!address.includes(':') || !URL.canParse(`http://[${address}]`)) return address
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::')
  const left = head.split(':').filter((word) => word !== '')
  const right = (tail ?? '').split(':').filter((word) => word !== '')
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length
  return [...left, ...Array<string>(zeros).fill('0'), ...right].slice(0, 4).join(':')
}

/** Read the client of a request with the trusted proxies of the installation. */
export function clientReader(limits: LimitsConfig): (c: Context) => string {
  const named = limits.trustedProxies.filter((entry) => entry !== 'private')
  const inside = named.length < limits.trustedProxies.length
  const list = named.length === 0 ? undefined : addressList(named)
  if (list !== undefined && list.names.size > 0) {
    throw new Error(`invalid limits.trustedProxies: ${[...list.names].join(', ')} is no address`)
  }
  const trusts = (address: string): boolean =>
    (inside && isPrivateAddress(address)) || list?.has(address) === true
  return (c) => {
    const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
    const peer = env?.incoming?.socket?.remoteAddress
    return clientAddress(peer, c.req.header('x-forwarded-for'), trusts)
  }
}

/** The answer to one request too many. */
export function tooMany(c: Context, seconds: number, what: string): Response {
  c.header('retry-after', String(seconds))
  return c.json(
    {
      error: `too many ${what}; wait ${seconds} second${seconds === 1 ? '' : 's'} and try again`,
      code: 'rate-limited',
    },
    429
  )
}

const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Limit the requests that change something. */
export function mountWriteLimit(app: Hono, limits: LimitsConfig): void {
  if (limits.writes === 0 && limits.writesTotal === 0) return
  const limiter = createLimiter(limits.writes, limits.writesTotal)
  const clientOf = clientReader(limits)
  app.use('/api/v1/*', async (c, next) => {
    if (READS.has(c.req.method)) return next()
    const seconds = limiter.take(clientOf(c))
    return seconds === 0 ? next() : tooMany(c, seconds, 'changes')
  })
}
