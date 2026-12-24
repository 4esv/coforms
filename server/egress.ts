// ADR 0024, SE-6, SE-7, I8: where a connector call may go. A person who may
// configure a connector chooses its URL, and the server stands inside a network
// that this person may not reach. So a call to a loopback, private, link-local
// or metadata address is refused, unless the installation names the host. The
// check reads the address that the connection uses, after the name is resolved,
// so a name that points inside or changes its answer does not pass.

import { lookup as resolve } from 'node:dns'
import { type IncomingMessage, request as requestHttp } from 'node:http'
import { request as requestHttps } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

/** What an installation says about the calls of its connectors. */
export type Egress = {
  /** Hosts, addresses and CIDR ranges inside the network that a connector may call. */
  readonly privateHosts: readonly string[]
  /** A demo server calls nothing: every visitor can be its administrator (ID-7). */
  readonly demo?: boolean
}

/** What a refused call answers. The outcome is on the log and on the page, so it says what to do. */
export const PRIVATE_ADDRESS =
  'the address is private; the installation can allow it in connectors.privateHosts'
export const DEMO_CALLS_NOTHING = 'a demo server calls no other system'

const INSIDE = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['168.63.129.16', 32],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  INSIDE.addSubnet(net, prefix, 'ipv4')
}
for (const [net, prefix] of [
  ['::', 127],
  ['64:ff9b:1::', 48],
  ['fc00::', 7],
  ['fe80::', 9],
  ['ff00::', 8],
] as const) {
  INSIDE.addSubnet(net, prefix, 'ipv6')
}

/** The IPv4 address that a mapped, compatible, NAT64 or 6to4 address carries. */
function embedded(address: string): string | undefined {
  const text = new URL(`http://[${address}]`).hostname.slice(1, -1)
  const [head, tail = ''] = text.split('::')
  const left = head === '' ? [] : head.split(':')
  const right = tail === '' ? [] : tail.split(':')
  const middle = text.includes('::') ? 8 - left.length - right.length : 0
  const words = [...left, ...Array<string>(middle).fill('0'), ...right].map((w) => parseInt(w, 16))
  const dotted = (high: number, low: number) =>
    [high >> 8, high & 255, low >> 8, low & 255].join('.')
  if (words[0] === 0x2002) return dotted(words[1], words[2])
  const nat64 = words[0] === 0x64 && words[1] === 0xff9b
  const zeros = words.slice(nat64 ? 2 : 0, 5).every((word) => word === 0)
  const last = nat64 ? words[5] === 0 : words[5] === 0 || words[5] === 0xffff
  return zeros && last ? dotted(words[6], words[7]) : undefined
}

/** Whether an address is loopback, private, link-local, metadata or otherwise not public. */
export function isPrivateAddress(address: string): boolean {
  const plain = address.replace(/%.*$/, '')
  const version = isIP(plain)
  if (version === 0) return true
  if (version === 4) return INSIDE.check(plain, 'ipv4')
  const inner = embedded(plain)
  return INSIDE.check(plain, 'ipv6') || (inner !== undefined && INSIDE.check(inner, 'ipv4'))
}

/** A list of addresses, CIDR ranges and, for connectors, host names, or an error that names the entry. */
export function addressList(entries: readonly string[]): {
  readonly has: (address: string) => boolean
  readonly names: ReadonlySet<string>
} {
  const list = new BlockList()
  const names = new Set<string>()
  for (const entry of entries) {
    const [address, prefix] = entry.split('/')
    const version = isIP(address)
    if (version === 0) {
      if (prefix !== undefined || !/^[\w.-]+$/.test(entry)) {
        throw new Error(`invalid address, range or host name: ${entry}`)
      }
      names.add(entry.toLowerCase())
      continue
    }
    const family = version === 4 ? 'ipv4' : 'ipv6'
    const bits = prefix === undefined ? (version === 4 ? 32 : 128) : Number(prefix)
    if (!/^\d*$/.test(prefix ?? '') || bits > (version === 4 ? 32 : 128)) {
      throw new Error(`invalid address, range or host name: ${entry}`)
    }
    list.addSubnet(address, bits, family)
  }
  return {
    names,
    has: (address) => {
      const version = isIP(address)
      return version !== 0 && list.check(address, version === 4 ? 'ipv4' : 'ipv6')
    },
  }
}

/** A call that the installation does not allow. */
export class EgressRefused extends Error {
  constructor() {
    super(PRIVATE_ADDRESS)
  }
}

/**
 * Send one request and answer its response, or throw `EgressRefused`. It
 * follows no redirect. `node:http` takes the resolver, so the address that is
 * checked is the address that is called; `fetch` would resolve the name again.
 */
export async function send(
  url: URL,
  init: {
    readonly method: string
    readonly headers: Headers
    readonly body?: string | undefined
    readonly signal: AbortSignal
  },
  egress: Egress
): Promise<IncomingMessage> {
  const allowed = addressList(egress.privateHosts)
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const named = allowed.names.has(host)
  const refused = (address: string): boolean =>
    !named && isPrivateAddress(address) && !allowed.has(address)
  // An address in the URL is not looked up, so it is checked here.
  if (isIP(host) !== 0 && refused(host)) throw new EgressRefused()
  const lookup: LookupFunction = (name, options, done) => {
    resolve(name, { ...options, all: true }, (error, found) => {
      if (error !== null) return done(error, '', 4)
      if (found.some((entry) => refused(entry.address))) return done(new EgressRefused(), '', 4)
      if (options.all === true) return done(null, found)
      done(null, found[0]?.address ?? '', found[0]?.family)
    })
  }
  const request = url.protocol === 'https:' ? requestHttps : requestHttp
  return new Promise((answer, fail) => {
    const sent = request(
      url,
      {
        method: init.method,
        headers: Object.fromEntries(init.headers),
        signal: init.signal,
        lookup,
        agent: false,
      },
      answer
    )
    sent.on('error', fail)
    sent.end(init.body)
  })
}
