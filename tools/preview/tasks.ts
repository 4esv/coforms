// The browser edition: four pieces of real work to start with. Each one finds
// its page in the workspace as it is now, as the person who does that work.

import type { Read } from './client.js'

export type TaskName = 'approve' | 'submit' | 'routing' | 'late'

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

/** The newest purchase that waits on this person, or anything else that does. */
async function waiting(read: Read): Promise<string | undefined> {
  const { principal } = (await read('/api/v1/session')) as Session
  const { items } = (await read('/api/v1/instances?limit=200')) as { items: readonly Row[] }
  const mine = items.filter(
    (row) => row.state === 'waiting' && row.assignees.some((each) => each.id === principal.id)
  )
  const row = mine.find((each) => each.flowSlug === FORM) ?? mine[0]
  return row === undefined ? undefined : `/requests/${row.id}`
}

export const TASKS: readonly Task[] = [
  {
    name: 'approve',
    title: 'Approve a request as a department chair',
    does: 'Read a purchase requisition and decide on it.',
    email: 'diane.kaplan@example.org',
    find: waiting,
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
