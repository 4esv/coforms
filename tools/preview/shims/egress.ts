// `server/egress.ts` in the browser edition: a page has no sockets and no name
// server, and the edition is a demo, which calls no other system (ADR 0024).

export type { Egress } from '../../../server/egress.js'

export const PRIVATE_ADDRESS = 'a page reaches no other system'
export const DEMO_CALLS_NOTHING = 'a demo server calls no other system'

export class EgressRefused extends Error {
  constructor() {
    super(DEMO_CALLS_NOTHING)
  }
}

export async function send(): Promise<never> {
  throw new EgressRefused()
}
