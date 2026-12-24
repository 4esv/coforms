// AS-1, AS-4, AC-1: who stands behind the targets of a workflow today, who may
// submit, and which outcomes the people of a step have not been given yet. All
// of it is what the reads say; a read that this person may not make says nothing.

import { useMemo } from 'react'
import { grantOutcome, grantStart, type OutcomeGrant } from '../../../../app/builder/grants.js'
import { principalOfStarter, splitList, startersOf } from '../../../../app/builder/model.js'
import { type FlowGrant, listGroups, readFlowGrants } from '../../../../client/client.js'
import { list } from '../../../lib/conditions.js'
import { invalidate, useQuery } from '../../../lib/query.js'
import { useSession } from '../../../lib/session.js'
import { outcomeVerb } from '../../../lib/words.js'
import type { Builder } from '../state/builder.js'
import { missingAccess, withTeams } from './access.js'
import type { People } from './problems.js'

export interface WorkflowPeople extends People {
  /** Who may submit, in words; undefined when this person may not read the access of the form. */
  readonly starters: string | undefined
  readonly starterIds: readonly string[]
  readonly grants: readonly FlowGrant[] | undefined
  /** The outcomes of the draft that nobody has given the people of its steps. */
  readonly missing: readonly OutcomeGrant[]
  readonly give: (grants: readonly OutcomeGrant[]) => Promise<void>
  /** Let a person, a group or a team submit the form (#232). */
  readonly letStart: (target: string) => Promise<void>
}

export function useWorkflowPeople(builder: Builder): WorkflowPeople {
  const { can, me } = useSession()
  const { slug, may, members, model, directory } = builder
  const say = builder.targetWords
  const groups = useQuery(can('org.grants') ? ['groups'] : null, listGroups, { staleMs: 300_000 })
  const grants = useQuery(may.grant || may.build ? ['forms', slug, 'grants'] : null, () =>
    readFlowGrants(slug)
  )
  return useMemo(() => {
    // A group or a person that this session may not read by name is said to be one, never by its id.
    const named = new Map(grants.data?.map((grant) => [grant.principal, grant.name]))
    const targetWords = (target: string): string => {
      const words = named.get(target) ?? say(target)
      if (!/[0-9a-f]{8}[ -][0-9a-f]{4}[ -]/i.test(words)) return words
      return target.startsWith('group:') ? 'a group of people' : 'Unknown person'
    }
    const held =
      grants.data === undefined
        ? undefined
        : withTeams(
            grants.data,
            directory.teams.map((team) => team.target)
          )
    const inGroups = new Map(
      (groups.data ?? []).map((group) => [`group:${group.id}`, group.members.map((m) => m.id)])
    )
    const starterIds = held === undefined ? [] : startersOf(held, slug)
    const names = starterIds.map((id) =>
      targetWords(/^(user|group|team):/.test(id) ? id : `user:${id}`)
    )
    return {
      words: targetWords,
      membersOf: (target) => inGroups.get(target) ?? members.get(target),
      starterIds,
      starters:
        grants.data === undefined
          ? undefined
          : names.length === 0
            ? 'nobody'
            : names.length > 3
              ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
              : list(names),
      grants: grants.data,
      missing: held === undefined ? [] : missingAccess(model, held, slug, starterIds, me.id),
      give: async (wanted) => {
        for (const grant of wanted) {
          await grantOutcome({ slug, actor: me.id, clock: Date.now }, grant)
        }
        invalidate('forms', slug, 'grants')
      },
      letStart: async (target) => {
        const by = { slug, actor: me.id, clock: Date.now }
        const principal = principalOfStarter(target)
        const [first] = model.steps
        if (principal === '' || first === undefined) return
        await grantStart(by, principal)
        await grantOutcome(by, {
          step: first.key,
          target: 'starter',
          principal,
          outcome: splitList(first.outcomes)[0] ?? 'submit',
        })
        invalidate('forms', slug, 'grants')
      },
    }
  }, [groups.data, grants.data, members, directory, model, slug, say, me.id])
}

/** Missing permissions in words, by step: "Priya Natarajan: Approve, Reject". */
export function missingWords(
  missing: readonly OutcomeGrant[],
  words: (target: string) => string
): readonly string[] {
  const byTarget = new Map<string, string[]>()
  for (const grant of missing) {
    const held = byTarget.get(grant.target) ?? []
    const verb = outcomeVerb(grant.outcome)
    if (!held.includes(verb)) held.push(verb)
    byTarget.set(grant.target, held)
  }
  return [...byTarget].map(([target, verbs]) => `${words(target)}: ${list(verbs)}`)
}
