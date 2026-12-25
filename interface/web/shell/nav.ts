// What the side navigation offers, by the scopes of the session. An entry that
// the session cannot open is absent; the server still authorizes every read.

import type { ComponentType, SVGProps } from 'react'
import { to } from '../lib/addresses.js'
import type { SessionValue } from '../lib/session.js'
import {
  AccessIcon,
  AgentIcon,
  AuditIcon,
  ConnectionIcon,
  DraftIcon,
  FormIcon,
  GroupIcon,
  InboxIcon,
  MailIcon,
  PeopleIcon,
  ReportIcon,
  RequestsIcon,
} from '../ui/icons.js'

export interface NavEntry {
  readonly label: string
  readonly href: string
  readonly icon: ComponentType<SVGProps<SVGSVGElement>>
  /** Words that find it in the command menu. */
  readonly keywords?: string
  readonly count?: 'inbox' | 'drafts'
  readonly show?: (session: SessionValue) => boolean
}

export interface NavGroup {
  readonly title: string
  readonly entries: readonly NavEntry[]
}

const admin = (session: SessionValue): boolean => session.can('org.grants')

const GROUPS: readonly NavGroup[] = [
  {
    title: 'Work',
    entries: [
      {
        label: 'Inbox',
        href: to.inbox(),
        icon: InboxIcon,
        count: 'inbox',
        keywords: 'tasks approvals',
      },
      { label: 'Requests', href: to.requests(), icon: RequestsIcon },
      { label: 'Drafts', href: to.drafts(), icon: DraftIcon, count: 'drafts' },
    ],
  },
  {
    title: 'Forms',
    entries: [
      {
        label: 'Forms',
        href: to.forms(),
        icon: FormIcon,
        keywords: 'catalog builder',
        // Who runs no form finds them all under New request.
        show: (session) => session.can('flow.build') || session.can('flow.edit'),
      },
      { label: 'Reports', href: to.reports(), icon: ReportIcon, keywords: 'insight performance' },
    ],
  },
  {
    title: 'Administration',
    entries: [
      { label: 'People', href: to.people(), icon: PeopleIcon, show: admin },
      {
        label: 'Groups and teams',
        href: to.groups(),
        icon: GroupIcon,
        show: (session) => admin(session) || session.can('org.teams'),
      },
      {
        label: 'Roles and access',
        href: to.access(),
        icon: AccessIcon,
        show: admin,
        keywords: 'grants scopes',
      },
      {
        label: 'Connections',
        href: to.connections(),
        icon: ConnectionIcon,
        show: (session) => session.can('org.connectors'),
      },
      {
        label: 'Agents',
        href: to.agents(),
        icon: AgentIcon,
        show: admin,
        keywords: 'keys programs automation',
      },
      {
        label: 'Email',
        href: to.email(),
        icon: MailIcon,
        show: admin,
        keywords: 'templates delivery',
      },
      {
        label: 'Audit log',
        href: to.audit(),
        icon: AuditIcon,
        show: admin,
        keywords: 'activity changes',
      },
    ],
  },
]

/**
 * The one entry that a page belongs to. A page that starts or fills in a request
 * belongs to "New request", which stands above the groups, and has none here.
 */
export function entryOf(path: string, groups: readonly NavGroup[]): string | undefined {
  if (startsRequest(path)) return undefined
  return groups
    .flatMap((group) => group.entries.map((entry) => entry.href))
    .filter((href) => path === href || path.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0]
}

/** Whether a page chooses or fills in a form for a new request. */
export const startsRequest = (path: string): boolean =>
  path === to.newRequest() || path.startsWith(`${to.newRequest()}/`)

/** The groups that this session sees; a group without an entry is absent. */
export function navFor(session: SessionValue): readonly NavGroup[] {
  return GROUPS.map((group) => ({
    ...group,
    entries: group.entries.filter((entry) => entry.show?.(session) !== false),
  })).filter((group) => group.entries.length > 0)
}
