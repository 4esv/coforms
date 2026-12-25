// Every address of the interface in one place, so that no screen writes a path
// by hand, and what became of the addresses before ADR 0025. Emails that went
// out hold the old ones, so they keep working.

const part = encodeURIComponent

export const to = {
  inbox: (): string => '/inbox',
  requests: (query: Readonly<Record<string, string>> = {}): string => {
    const search = new URLSearchParams(query)
    return search.size === 0 ? '/requests' : `/requests?${search}`
  },
  /** One request, by its number when the read gave one. */
  request: (id: string): string => `/requests/${part(id)}`,
  newRequest: (form?: string): string =>
    form === undefined ? '/requests/new' : `/requests/new/${part(form)}`,
  /** The form again, with the answers of an earlier request in it. */
  copyRequest: (form: string, number: string): string =>
    `/requests/new/${part(form)}?${new URLSearchParams({ from: number })}`,
  drafts: (): string => '/drafts',
  draft: (id: string): string => `/drafts/${part(id)}`,
  review: (id: string): string => `/drafts/${part(id)}/review`,
  forms: (): string => '/forms',
  form: (slug: string): string => `/forms/${part(slug)}`,
  editForm: (slug: string, tab = 'fields'): string => `/forms/${part(slug)}/edit/${tab}`,
  newForm: (): string => '/forms/new',
  versions: (slug: string): string => `/forms/${part(slug)}/versions`,
  reports: (slug?: string): string => (slug === undefined ? '/reports' : `/reports/${part(slug)}`),
  notifications: (): string => '/notifications',
  people: (id?: string): string => (id === undefined ? '/people' : `/people/${part(id)}`),
  groups: (id?: string): string => (id === undefined ? '/groups' : `/groups/${part(id)}`),
  access: (): string => '/access',
  role: (key: string): string => `/access/roles/${part(key)}`,
  checkAccess: (query: Readonly<Record<string, string>> = {}): string =>
    `/access/check?${new URLSearchParams(query)}`,
  connections: (name?: string): string =>
    name === undefined ? '/connections' : `/connections/${part(name)}`,
  email: (): string => '/email',
  /** The agents of everybody; those of the reader stand under their preferences. */
  agents: (): string => '/agents',
  audit: (query: Readonly<Record<string, string>> = {}): string => {
    const search = new URLSearchParams(query)
    return search.size === 0 ? '/audit' : `/audit?${search}`
  },
  preferences: (part?: string): string =>
    part === undefined ? '/preferences' : `/preferences/${part}`,
} as const

/** The present address of an old one, or undefined when the address is a present one. */
export function movedTo(url: URL): string | undefined {
  const { pathname, searchParams: query } = url
  const brief: Readonly<Record<string, string>> = {
    '/admin': '/people',
    '/admin/people': '/people',
    '/admin/groups': '/groups',
    '/admin/access': '/access',
    '/admin/connections': '/connections',
    '/admin/email': '/email',
    '/admin/audit': '/audit',
  }
  if (brief[pathname] !== undefined) return brief[pathname]
  // The search is a menu over every page; an address with words shows the requests that hold them.
  if (pathname === '/search') return to.requests({ q: query.get('q') ?? '' })
  const start = /^\/forms\/([^/]+)\/new$/.exec(pathname)
  if (start?.[1] !== undefined) return `/requests/new/${start[1]}`
  if (!['/', '/app', '/app/', '/app/index.html'].includes(pathname)) return undefined
  const on = (name: string): boolean => query.get(name) === '1'
  const form = query.get('flow') ?? query.get('slug') ?? ''
  const instance = query.get('instance')
  if (instance !== null) return to.request(instance)
  if (on('submissions')) {
    if (form !== '' && query.get('view') === 'time') return to.reports(form)
    const states: Readonly<Record<string, string>> = { overdue: 'overdue', done: 'completed' }
    return to.requests({
      ...(form === '' ? {} : { form }),
      ...(query.get('view') === 'board' ? { layout: 'board' } : {}),
      ...(states[query.get('state') ?? ''] === undefined
        ? {}
        : { view: states[query.get('state') ?? ''] as string }),
    })
  }
  if (on('users')) return to.people()
  if (on('groups') || on('teams')) return to.groups()
  if (on('changes')) return to.audit()
  if (on('templates')) return to.email()
  if (on('connections')) return to.connections()
  if (on('queue')) return to.requests({ view: 'no-assignee' })
  if (on('forms')) return to.forms()
  if (on('new')) return to.newForm()
  if (form !== '') return on('builder') ? to.editForm(form) : to.newRequest(form)
  return to.inbox()
}
