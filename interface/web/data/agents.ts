// The agents of a person, and those of everybody for an administrator (S19):
// the reads, and what each permission and state is in words. The server keeps
// the rules (A9): the words here only say them.

import {
  type Agent,
  type AgentList,
  type AgentPermission,
  listAgents,
  listMyAgents,
} from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import { humanize, type Tone } from '../lib/words.js'

export type { Agent, AgentPermission }

const MINE = ['agents', 'mine'] as const

export const useMyAgents = (): Query<AgentList> => useQuery(MINE, listMyAgents)
export const useAllAgents = (): Query<AgentList> => useQuery(['agents', 'all'], listAgents)

/** What a key can allow, and what that means. The order is that of the engine. */
export const PERMISSIONS: readonly {
  readonly key: AgentPermission
  readonly label: string
  readonly about: string
}[] = [
  {
    key: 'read',
    label: 'Read',
    about: 'The requests, forms and lists that you can read. Every agent can do this.',
  },
  {
    key: 'prepare',
    label: 'Prepare decisions',
    about: 'Propose an outcome for a request that waits on you, with its reasons. You decide.',
  },
  {
    key: 'fill',
    label: 'Fill in forms',
    about: 'Start a draft for you, write its answers, and comment on your own requests.',
  },
  {
    key: 'submit',
    label: 'Submit requests',
    about: 'Submit a request in your name. A form that asks for a signature stays with you.',
  },
  {
    key: 'build',
    label: 'Build forms',
    about: 'Change the draft of a form that you can change. You publish it.',
  },
]

/** The one thing that no permission changes. */
export const NEVER =
  'No agent can approve, reject or return a request, sign, publish a form, change access, take over a task or undo a decision. That is always yours.'

export const permissionWords = (may: readonly AgentPermission[]): string =>
  PERMISSIONS.filter(({ key }) => may.includes(key))
    .map(({ label }, at) => (at === 0 ? label : label.toLowerCase()))
    .join(', ')

/** The forms of a key by their titles. `*` counts also the ones that the person gets later. */
export const formsOfAgent = (
  { flows }: Pick<Agent, 'flows'>,
  titles: ReadonlyMap<string, string>
): string =>
  flows.includes('*')
    ? 'Every form'
    : flows.map((slug) => titles.get(slug) ?? humanize(slug)).join(', ')

const STATES: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  active: { label: 'Active', tone: 'success' },
  expired: { label: 'Expired', tone: 'neutral' },
  ended: { label: 'Ended', tone: 'neutral' },
}

export const stateOfAgent = ({ state }: Pick<Agent, 'state'>) => ({
  key: state,
  ...(STATES[state] ?? { label: humanize(state), tone: 'neutral' as const }),
})

/** The ones that work come first, then the newest. */
export const byStanding = (agents: readonly Agent[]): readonly Agent[] =>
  [...agents].sort(
    (a, b) =>
      Number(b.state === 'active') - Number(a.state === 'active') || b.createdAt - a.createdAt
  )
