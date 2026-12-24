// Where a sign-in leads: the page that asked for it, and only on this server.

import { isScreen } from '../../lib/router.js'

/** The path to go on to. Another host, or the sign-in itself, becomes the start. */
export function returnPath(value: string | null, origin: string): string {
  if (value === null || !value.startsWith('/') || !URL.canParse(value, origin)) return '/'
  const url = new URL(value, origin)
  if (url.origin !== origin || url.pathname.startsWith('//')) return '/'
  if (['/sign-in', '/signed-out'].includes(url.pathname)) return '/'
  return `${url.pathname}${url.search}${url.hash}`
}

const PLACES: Readonly<Record<string, string>> = {
  requests: 'Requests',
  drafts: 'Drafts',
  forms: 'Forms',
  reports: 'Reports',
  notifications: 'Notifications',
  people: 'People',
  groups: 'Groups and teams',
  access: 'Roles and access',
  connections: 'Connections',
  email: 'Email',
  audit: 'the audit log',
  preferences: 'Preferences',
}

/** What opens after the sign-in, for the line that says so; nothing for the start page. */
export function leadsTo(path: string): string | undefined {
  const [first = '', second = ''] = path
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean)
  if (!isScreen(path)) return undefined
  if (first === 'requests' && /^[A-Z]+-\d+$/.test(second)) return second
  if (first === 'requests' && second === 'new') return 'a new request'
  if (first === 'requests' && second !== '') return 'a request'
  return PLACES[first]
}
