// VT-1, VT-2, AS-2, AC-4, I8, I12: the inbox as rows of the request list, with
// what the reader may do with each and the count of every tab in one read. The
// engine says which request belongs in which tab (engine/inbox.ts); this module
// loads what the list loads (board.ts).

import type { Hono } from 'hono'
import type { Pool } from 'pg'
import {
  INBOX_TABS,
  type InboxPlace,
  type InboxRequest,
  inboxOffer,
  inboxPlaces,
} from '../engine/inbox.js'
import { refreshLiveTargets } from '../engine/resolve.js'
import {
  type BoardReader,
  type ListLens,
  listSubmissions,
  type Readable,
  readBoardQuery,
  versionOf,
} from './board.js'
import type { Door } from './door.js'
import type { RequestIndex } from './requests.js'

export function mountInbox(app: Hono, door: Door): void {
  const { pool } = door
  app.get('/api/v1/inbox/requests', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const tab = c.req.query('tab') || 'assigned'
    if (!INBOX_TABS.includes(tab as InboxPlace)) {
      return c.json({ error: `tab is one of ${INBOX_TABS.join(', ')}` }, 400)
    }
    // What is due first comes first, unless the reader asks for another order.
    const query = readBoardQuery((name) =>
      name === 'sort' ? c.req.query('sort') || 'due' : c.req.query(name)
    )
    if ('error' in query) return c.json({ error: query.error }, 400)
    const reader = door.reader(entered.caller.principal)
    const waiting = await decisionsOf(pool, reader.principal.id)
    return c.json(
      await listSubmissions(pool, reader, query, (read, requests) =>
        inboxLens(reader, tab as InboxPlace, waiting, read, requests)
      )
    )
  })
}

/** The group steps that still wait for the decision of one person (AS-7), as `instance/step`. */
async function decisionsOf(pool: Pool, person: string): Promise<ReadonlySet<string>> {
  const found = await pool.query<{ instance_id: string; step: string }>(
    `select instance_id, step from tasks where completion->'pending' ? $1`,
    [person]
  )
  return new Set(found.rows.map((row) => `${row.instance_id}/${row.step}`))
}

function inboxLens(
  reader: BoardReader,
  tab: InboxPlace,
  waiting: ReadonlySet<string>,
  read: Readable,
  requests: RequestIndex
): ListLens {
  const me = reader.principal.id
  const { resolve } = read.reader
  const byId = new Map<string, InboxRequest>()
  for (const instance of read.instances) {
    const version = versionOf(instance, read.versions)
    if (version === undefined) continue
    byId.set(instance.instanceId, {
      instance: { ...instance, assignees: refreshLiveTargets(instance.assignees, resolve) },
      definition: version.definition,
      pending: waiting.has(`${instance.instanceId}/${instance.currentStep}`),
    })
  }
  const placesOf = (id: string): ReadonlySet<InboxPlace> => {
    const request = byId.get(id)
    return request === undefined ? new Set() : inboxPlaces(me, request)
  }
  return {
    keep: (row) => placesOf(row.id).has(tab),
    counts: (rows) => {
      const counts = { assigned: 0, available: 0, returned: 0, started: 0 }
      for (const row of rows) for (const place of placesOf(row.id)) counts[place] += 1
      return counts
    },
    more: (row) => {
      const request = byId.get(row.id)
      if (request === undefined) return {}
      const step = request.definition.steps.find(({ key }) => key === row.currentStep)
      return {
        ...inboxOffer(me, request, {
          grants: read.grants,
          // The answers decide only whether one is missing; none of them leaves the server.
          values: requests.get(row.id)?.values ?? {},
        }),
        ...(step?.label === undefined ? {} : { stepLabel: step.label }),
        ...(step?.outcomeLabels === undefined ? {} : { outcomeLabels: step.outcomeLabels }),
      }
    },
  }
}
