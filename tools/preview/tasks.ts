// The browser edition: six pieces of real work to start with. Each one finds
// its page in the workspace as it is now, as the person who does that work.

import type { Read } from './client.js'

export type TaskName = 'approve' | 'offices' | 'stand-in' | 'submit' | 'routing' | 'late'

export type Task = {
  /** The name in the address of the page: `#approve` opens it. */
  readonly name: TaskName
  readonly title: string
  /** What the person does there. */
  readonly does: string
  /** Who does this work (server/demo/people.ts). */
  readonly email: string
  /** The page to open, or nothing when no such work waits. */
  readonly find: (read: Read) => Promise<string | undefined>
}

type Row = {
  readonly id: string
  readonly flowSlug: string
  readonly state: string
  readonly assignees: readonly { readonly id: string }[]
}
type Session = { readonly principal: { readonly id: string } }

const FORM = 'purchase-requisition'

/** What waits on this person by name, purchases first, and first of all what an agent prepared. */
async function waiting(read: Read): Promise<string | undefined> {
  const { principal } = (await read('/api/v1/session')) as Session
  const { items } = (await read('/api/v1/instances?limit=200')) as { items: readonly Row[] }
  const mine = items
    .filter(
      (row) => row.state === 'waiting' && row.assignees.some((each) => each.id === principal.id)
    )
    .sort((a, b) => Number(b.flowSlug === FORM) - Number(a.flowSlug === FORM))
  for (const { id } of mine) {
    const { prepared } = (await read(`/api/v1/instances/${id}`)) as {
      readonly prepared?: readonly unknown[]
    }
    if (prepared !== undefined && prepared.length > 0) return `/requests/${id}`
  }
  return mine[0] === undefined ? undefined : `/requests/${mine[0].id}`
}

type InboxRow = {
  readonly id: string
  /** The parts of the step that this person may decide, when several offices decide at once. */
  readonly myParts?: readonly unknown[]
  /** The person who is away, when this one stands in. */
  readonly standsFor?: { readonly id: string }
}

/** The first request in the inbox of this person that is of a kind. */
const inInbox =
  (kind: (row: InboxRow) => boolean) =>
  async (read: Read): Promise<string | undefined> => {
    const { items } = (await read('/api/v1/inbox/requests?tab=assigned&limit=200')) as {
      items: readonly InboxRow[]
    }
    const row = items.find(kind)
    return row === undefined ? undefined : `/requests/${row.id}`
  }

export const TASKS: readonly Task[] = [
  {
    name: 'approve',
    title: 'Approve a request as a department chair',
    does: 'An agent prepared a decision with its reasons. Use it or make your own.',
    email: 'diane.kaplan@example.org',
    find: waiting,
  },
  {
    name: 'offices',
    title: 'Decide for one of several offices',
    does: 'They review a purchase at the same time. Add the part of information security.',
    email: 'priya.natarajan@example.org',
    find: inInbox((row) => (row.myParts?.length ?? 0) > 0),
  },
  {
    name: 'stand-in',
    title: 'Decide for a colleague who is away',
    does: 'You stand in for another chair, and the history names you both.',
    email: 'diane.kaplan@example.org',
    find: inInbox((row) => row.standsFor !== undefined),
  },
  {
    name: 'submit',
    title: 'Submit a purchase requisition',
    does: 'Fill in the form and send it for approval.',
    email: 'monica.alvarez@example.org',
    find: async () => `/requests/new/${FORM}`,
  },
  {
    name: 'routing',
    title: 'Change the routing of a form',
    does: 'Add or move an approval step, then publish.',
    email: 'eric.halvorsen@example.org',
    find: async () => `/forms/${FORM}/edit/workflow`,
  },
  {
    name: 'late',
    title: 'See where work is late',
    does: 'Compare forms, steps and people by time.',
    email: 'eric.halvorsen@example.org',
    find: async () => '/reports',
  },
]
