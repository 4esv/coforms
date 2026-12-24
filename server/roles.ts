// AC-3, AC-6, I8, A9, ADR 0030: who may do what, in the words of an
// administrator. The engine knows scopes and no roles (AC-1). A role here is a
// name for a set of scopes, read back from the grants: it decides nothing, and
// the scopes of each holder stand beside it.

import type { Grant } from '../engine/authorize.js'

export type Role = {
  readonly key: string
  readonly name: string
  readonly description: string
  readonly level: 'organization' | 'form' | 'step'
  /** The scopes that make a holder one. */
  readonly needs: readonly string[]
  /** The scopes that the role stands for. A lesser role inside them is not named again. */
  readonly scopes: readonly string[]
}

const EDITOR = ['flow.edit', 'flow.dryrun', 'instance.read', 'instance.timeline', 'task.reassign']

/** The roles, the ones that hold the most first. */
export const ROLES: readonly Role[] = [
  {
    key: 'administrator',
    name: 'Administrator',
    description: 'Manages people and access for the whole organization.',
    level: 'organization',
    needs: ['org.grants'],
    scopes: ['org.grants', 'org.teams', 'org.connectors', 'org.impersonate'],
  },
  {
    key: 'team-manager',
    name: 'Team manager',
    description: 'Creates teams and changes who is in them.',
    level: 'organization',
    needs: ['org.teams'],
    scopes: ['org.teams'],
  },
  {
    key: 'connector-manager',
    name: 'Connector manager',
    description: 'Sets up the systems that forms read from and write to.',
    level: 'organization',
    needs: ['org.connectors'],
    scopes: ['org.connectors'],
  },
  {
    key: 'builder',
    name: 'Builder',
    description: 'Changes every part of a form and publishes it.',
    level: 'form',
    needs: ['flow.build'],
    scopes: ['flow.build', ...EDITOR],
  },
  {
    key: 'editor',
    name: 'Editor',
    description: 'Changes the wording of a form and publishes it.',
    level: 'form',
    needs: ['flow.edit'],
    scopes: EDITOR,
  },
  {
    key: 'owner',
    name: 'Form owner',
    description: 'Reassigns tasks and hears of requests that reached nobody.',
    level: 'form',
    needs: ['task.reassign'],
    scopes: ['task.reassign'],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'Reads every request of a form.',
    level: 'form',
    needs: ['instance.read'],
    scopes: ['instance.read', 'instance.timeline'],
  },
  {
    key: 'approver',
    name: 'Approver',
    description: 'Approves or rejects at a step that is assigned to them.',
    level: 'step',
    needs: ['step.outcome:approve'],
    scopes: ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:send_back'],
  },
  {
    key: 'reviewer',
    name: 'Reviewer',
    description: 'Returns requests for changes at a step that is assigned to them.',
    level: 'step',
    needs: ['step.outcome:send_back'],
    scopes: ['step.outcome:send_back'],
  },
  {
    key: 'starter',
    name: 'Requester',
    description: 'Starts requests on a form.',
    level: 'form',
    needs: ['instance.start'],
    scopes: ['instance.start', 'flow.read'],
  },
]

const CUSTOM = {
  key: 'custom',
  name: 'Custom access',
  description: 'Scopes that match no role.',
  level: 'form',
  scopes: [],
} as const

export type Holding = {
  readonly principal: string
  readonly resource: string
  /** Everything that the principal holds on the resource. */
  readonly scopes: readonly string[]
}

/** The roles with who holds each one and where. The last one gathers what matches none. */
export function rolesOf(grants: readonly Grant[]) {
  const held = new Map<string, { principal: string; resource: string; scopes: Set<string> }>()
  for (const { principal, resource, scopes } of grants) {
    const key = `${principal} ${resource}`
    const holding = held.get(key) ?? { principal, resource, scopes: new Set() }
    for (const scope of scopes) holding.scopes.add(scope)
    held.set(key, holding)
  }
  const holders = new Map<string, Holding[]>()
  for (const { principal, resource, scopes } of held.values()) {
    const holding = { principal, resource, scopes: [...scopes] }
    const left = new Set(scopes)
    const keys = ROLES.flatMap((role) => {
      if (!role.needs.every((scope) => left.has(scope))) return []
      for (const scope of role.scopes) left.delete(scope)
      return [role.key]
    })
    for (const key of keys.length === 0 ? [CUSTOM.key] : keys) {
      holders.set(key, [...(holders.get(key) ?? []), holding])
    }
  }
  return [...ROLES, CUSTOM].map((role) => {
    const { key, name, description, level, scopes } = role
    return { key, name, description, level, scopes, holders: holders.get(key) ?? [] }
  })
}
