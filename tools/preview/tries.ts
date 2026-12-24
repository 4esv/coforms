// The browser edition: three things to try. Each one is an arrangement of the
// screens, a person and an address for each, that it finds in the demo as it is
// now. The interface does the rest.

import type { Read } from './client.js'
import type { DemoPerson } from './worker.js'

/** What one screen shows. */
export type Scene = { readonly person: string; readonly url: string }

export type Try = {
  /** The name in the address of the page: `#approve` starts it. */
  readonly name: 'approve' | 'build' | 'overview'
  readonly label: (first: string) => string
  /** The screens to open, or what to say when there is nothing to show. */
  readonly find: (from: Cast) => Promise<readonly Scene[] | string>
}

export type Cast = {
  readonly people: readonly DemoPerson[]
  /** The person that the page starts as. */
  readonly first: DemoPerson
  readonly as: (person: string) => Promise<Read>
}

type Row = {
  readonly id: string
  readonly flowSlug: string
  readonly state: string
  readonly starter?: { readonly id: string }
  readonly assignees: readonly { readonly id: string }[]
}

/** An open request for the first person, beside the person who waits for the answer. */
async function approve({ people, first, as }: Cast): Promise<readonly Scene[] | string> {
  const read = await as(first.id)
  const { items } = (await read('/api/v1/instances?limit=100')) as { items: readonly Row[] }
  const known = new Set(people.map((person) => person.id))
  // The purchase requisition is the plainest one, and most people know one.
  const rank = (row: Row): number =>
    (row.assignees.some((each) => each.id === first.id) ? 0 : 2) +
    (row.flowSlug === 'purchase-requisition' ? 0 : 1)
  const open = items
    .filter((row) => row.state === 'waiting' && known.has(row.starter?.id ?? ''))
    .sort((a, b) => rank(a) - rank(b))
  // A small sum ends with the manager. The largest one goes on to somebody, who gets a mail.
  const best = open.filter((row) => rank(row) === rank(open[0]))
  const sums = new Map<Row, number>()
  for (const row of best.slice(0, 6)) {
    const { values } = (await read(`/api/v1/instances/${row.id}`)) as {
      values?: { total?: unknown }
    }
    sums.set(row, Number(values?.total ?? 0))
  }
  best.sort((a, b) => (sums.get(b) ?? 0) - (sums.get(a) ?? 0))
  for (const row of [...best, ...open]) {
    const decider =
      row.assignees.find((each) => each.id === first.id) ??
      row.assignees.find((each) => known.has(each.id))
    if (decider === undefined || row.starter === undefined || decider.id === row.starter.id)
      continue
    const url = `/?flow=${row.flowSlug}&instance=${row.id}`
    return [
      { person: decider.id, url },
      { person: row.starter.id, url },
    ]
  }
  return 'Nobody has a request waiting. Start a form first, or start the demo over.'
}

type Grant = { readonly principal: string; readonly scopes: readonly string[] }

/** One draft on two screens, each with a person who may change it. */
async function build({ people, first, as }: Cast): Promise<readonly Scene[] | string> {
  const read = await as(first.id)
  const flows = (await read('/api/v1/flows')) as { slug: string }[]
  const slugs = flows.map((flow) => flow.slug)
  for (const slug of ['purchase-requisition', ...slugs].filter((each) => slugs.includes(each))) {
    const grants = (await read(`/api/v1/flows/${slug}/grants`)) as readonly Grant[]
    const editor = people.find(
      (each) =>
        each !== first &&
        grants.some((grant) => grant.principal === each.id && grant.scopes.includes('flow.edit'))
    )
    if (editor === undefined) continue
    const url = `/?flow=${slug}&builder=1`
    return [
      { person: first.id, url },
      { person: editor.id, url },
    ]
  }
  return 'No form here has a second person who may change it. Share one from its builder first.'
}

export const TRIES: readonly Try[] = [
  { name: 'approve', label: (first) => `Approve a request as ${first}`, find: approve },
  { name: 'build', label: () => 'Build a form with someone beside you', find: build },
  {
    name: 'overview',
    label: () => 'See where everything stands',
    find: async ({ first }) => [{ person: first.id, url: '/?submissions=1' }],
  },
]
