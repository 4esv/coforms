// The reads and the changes behind people, groups, teams and roles. Every one
// of them is the server's to refuse; a screen shows the refusal (A9, I8).

import { useMemo } from 'react'
import {
  appendOperation,
  type DirectoryGroup,
  type DirectoryUser,
  listFlows,
  listGroups,
  listInstances,
  listRoles,
  listTeams,
  listUsers,
  type Operation,
  type Role,
  readFlow,
  type Team,
} from '../../client/client.js'
import { type Problem, problemOf } from '../lib/errors.js'
import { invalidate, type Query, readOnce, useQuery } from '../lib/query.js'
import { useSession } from '../lib/session.js'
import { operationId, operationTime } from '../lib/sources.js'
import { humanize } from '../lib/words.js'
import type { Directory, FormSteps, StepOutcomes } from './access.js'

export const useUsers = (on = true): Query<readonly DirectoryUser[]> =>
  useQuery(on ? ['people'] : null, listUsers, { staleMs: 60_000 })
export const useGroups = (on = true): Query<readonly DirectoryGroup[]> =>
  useQuery(on ? ['groups'] : null, listGroups, { staleMs: 60_000 })
export const useTeams = (): Query<readonly Team[]> =>
  useQuery(['teams'], listTeams, { staleMs: 60_000 })
export const useRoles = (on = true): Query<readonly Role[]> =>
  useQuery(on ? ['roles'] : null, listRoles, { staleMs: 60_000 })

/** The people, groups and teams that this session may name. Undefined until all of them are there. */
export function useDirectory(): Directory | undefined {
  const { can, demoPeople } = useSession()
  const admin = can('org.grants')
  const users = useUsers(admin)
  const groups = useGroups(admin)
  const teams = useTeams()
  return useMemo(() => {
    const settled = (query: Query<unknown>): boolean =>
      query.data !== undefined || query.problem !== undefined
    if (!settled(teams) || (admin && !(settled(users) && settled(groups)))) return undefined
    return {
      people:
        users.data ??
        (demoPeople ?? []).map((person) => ({ ...person, email: '', title: person.title ?? '' })),
      groups: groups.data ?? [],
      teams: teams.data ?? [],
    }
  }, [admin, demoPeople, users, groups, teams])
}

/** A published form with the steps that its work goes through. */
export interface FormRead extends FormSteps {
  readonly outcomes: readonly StepOutcomes[]
}

async function readForms(): Promise<readonly FormRead[]> {
  const flows = (await listFlows()).filter((flow) => flow.publishedVersion !== undefined)
  const read = await Promise.all(
    flows.map(async (flow): Promise<readonly FormRead[]> => {
      try {
        const { definition } = await readOnce(['form', flow.slug, 'published'], () =>
          readFlow(flow.slug)
        )
        const steps = (definition.steps ?? []) as readonly {
          readonly key: string
          readonly label?: string
          readonly outcomes?: readonly string[]
          readonly targets?: readonly unknown[]
          readonly escalationTargets?: readonly unknown[]
          readonly parts?: FormSteps['steps'][number]['parts']
        }[]
        return [
          {
            slug: flow.slug,
            title: flow.title ?? humanize(flow.slug),
            steps,
            outcomes: steps.map(({ key, label, outcomes = [] }) => ({
              key,
              name: label ?? humanize(key),
              outcomes,
            })),
          },
        ]
      } catch {
        // A form that the reader may not open is not one that this can name.
        return []
      }
    })
  )
  return read.flat()
}

export { useForms } from './requests.js'

/** The published forms with their steps: what "Used in" and "Check access" need. */
export const useFormSteps = (on = true): Query<readonly FormRead[]> =>
  useQuery(on ? ['forms', 'steps'] : null, readForms, { staleMs: 120_000 })

/** The open requests of a person: held by them, or waiting for them to claim. */
export const useOpenWork = (id: string) =>
  useQuery(['requests', 'of', id], () =>
    listInstances(
      undefined,
      undefined,
      'waiting',
      undefined,
      undefined,
      undefined,
      'due',
      200,
      undefined,
      'asc',
      id
    )
  )

/** Everything that a change of people, teams or access makes stale. */
export function changedPeople(): void {
  for (const part of ['people', 'groups', 'teams', 'roles', 'grants', 'audit', 'requests', 'inbox'])
    invalidate(part)
}

export const GRANT = 'config.grant.changed@1'
export const TEAM = 'config.team.changed@1'

/** Answers why the server refused a change, or undefined when it stands. */
export async function attempt(act: () => Promise<unknown>): Promise<Problem | undefined> {
  try {
    await act()
    changedPeople()
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}

type Payload = Operation['payload']

/** Post changes of configuration in order; each is an event of its own on the log (I14). */
export function useChange(): (
  type: typeof GRANT | typeof TEAM,
  ...payloads: readonly Payload[]
) => Promise<Problem | undefined> {
  const { me } = useSession()
  return (type, ...payloads) =>
    attempt(async () => {
      for (const payload of payloads) {
        await appendOperation({
          id: operationId(),
          type,
          at: operationTime(),
          actor: me.id,
          payload,
        })
      }
      // The change may be about the reader: their own navigation and buttons follow it.
      invalidate('session')
    })
}
