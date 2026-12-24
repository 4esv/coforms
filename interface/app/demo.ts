// Issue #290, #291, ID-7: the demo directory as the interface sees it. A
// server on the demo directory says so in the session read and names its
// people; any other server names none, and nothing of this shows.

import * as client from '../client/client.js'

export interface DemoPerson {
  readonly id: string
  readonly displayName: string
  /** The job title, when the directory holds one. */
  readonly title?: string
}

/** The demo people of a session, or undefined on a server with a real directory. */
export function demoOf(
  session: object | undefined
): { readonly people: readonly DemoPerson[] } | undefined {
  const { demo, people } = (session ?? {}) as { demo?: unknown; people?: unknown }
  if (demo !== true || !Array.isArray(people)) return undefined
  return { people: people as readonly DemoPerson[] }
}

/** Open a session as another demo person (ID-7). */
export async function chooseDemoPerson(principal: string): Promise<void> {
  const choose = (client as Readonly<Record<string, unknown>>).chooseDemoPerson
  if (typeof choose !== 'function') throw new Error('This server has no demo people.')
  await (choose as (body: { principal: string }) => Promise<unknown>)({ principal })
}
