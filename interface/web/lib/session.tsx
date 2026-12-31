// Who is signed in and what their session opens. The scopes decide only what
// the navigation offers; the server authorizes every read and write (A9, I8).

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { chooseDemoPerson, demoOf } from '../../app/demo.js'
import { openSync, type Sync } from '../../app/sync.js'
import {
  type DemoPerson,
  listUsers,
  logout,
  type Principal,
  readSession,
  type Session,
  setClient,
} from '../../client/client.js'
import { SessionEnded } from '../screens/errors/ErrorPages.js'
import type { Problem } from './errors.js'
import { forgetAll, onSignedOut, saySignedOut, useQuery } from './query.js'

/** A person as a list shows one. */
export interface PersonRef {
  readonly id: string
  readonly displayName: string
  readonly title?: string
}

export interface SessionValue {
  readonly session: Session
  readonly me: Principal
  /** The job title, when the directory names one. */
  readonly title: string | undefined
  /** What this person is here, in a word of the server; it is for the eye and no permission. */
  readonly role: string
  /** Whether a grant holds the scope: on the organization, on one form, or on any when none is named. */
  readonly can: (scope: string, slug?: string) => boolean
  /** The people of a demo server, to view it as another of them; undefined on every other server. */
  readonly demoPeople: readonly DemoPerson[] | undefined
  readonly viewAs: (id: string) => Promise<void>
  readonly signOut: () => Promise<void>
  /** The sealed local store and its queue (RT-3, RT-5, I11). */
  readonly sync: Sync
}

/** Exported for the tests that render a screen without a server. */
export const SessionContext = createContext<SessionValue | undefined>(undefined)

/** The session of the page. A screen renders inside one always. */
export function useSession(): SessionValue {
  const value = useContext(SessionContext)
  if (value === undefined) throw new Error('useSession outside a session')
  return value
}

export function goToSignIn(): void {
  const returnTo = window.location.pathname + window.location.search
  window.location.assign(`/sign-in?${new URLSearchParams({ returnTo })}`)
}

/** The local store of the page. A session that is read again, after a change of access, keeps it. */
let store: { readonly person: string; readonly sync: Sync } | undefined

async function open(): Promise<{ readonly session: Session; readonly sync: Sync }> {
  if (store === undefined) setClient({ baseUrl: window.location.origin, token: '' })
  const session = await readSession()
  setClient({ baseUrl: window.location.origin, token: '', csrfToken: session.csrfToken })
  const person = session.principal.id
  if (store?.person !== person) store = { person, sync: await openSync(person, saySignedOut) }
  return { session, sync: store.sync }
}

export function SessionProvider(props: {
  readonly children: ReactNode
  readonly waiting: ReactNode
  readonly failed: (problem: Problem, again: () => void) => ReactNode
}): ReactNode {
  const opened = useQuery(['session'], open, { staleMs: Number.POSITIVE_INFINITY })
  // A person who works keeps the page and what they wrote on it; a first visit goes on at once.
  const [ended, setEnded] = useState(false)
  const working = useRef(false)
  working.current = opened.data !== undefined
  useEffect(() => onSignedOut(() => (working.current ? setEnded(true) : goToSignIn())), [])
  const value = useMemo(
    () =>
      opened.data === undefined ? undefined : sessionValue(opened.data.session, opened.data.sync),
    [opened.data]
  )
  if (value !== undefined) {
    return (
      <SessionContext value={value}>
        {props.children}
        {ended ? <SessionEnded onSignIn={goToSignIn} /> : null}
      </SessionContext>
    )
  }
  if (opened.problem === undefined || opened.problem.kind === 'signed-out') return props.waiting
  return props.failed(opened.problem, () => void opened.reload())
}

function sessionValue(session: Session, sync: Sync): SessionValue {
  const { grants, principal } = session
  const can = (scope: string, slug?: string): boolean =>
    grants.some(
      (grant) =>
        grant.scopes.includes(scope) &&
        (slug === undefined ||
          ['org', '*', 'flow:*', `flow:${slug}`].includes(grant.resource) ||
          grant.resource.startsWith(`flow:${slug}/`))
    )
  const demo = demoOf(session)
  return {
    session,
    me: principal,
    title: demo?.people.find((person) => person.id === principal.id)?.title,
    role: session.role ?? 'Member',
    can,
    demoPeople: demo?.people,
    sync,
    viewAs: async (id) => {
      await sync.destroy()
      await chooseDemoPerson(id)
      forgetAll()
      window.location.assign('/inbox')
    },
    signOut: async () => {
      // The local copy goes first (I11): a shared computer keeps nothing.
      await sync.destroy()
      await logout()
      forgetAll()
      // A demo goes back to its people, for the next one to choose.
      window.location.assign(demo === undefined ? '/signed-out' : '/sign-in')
    },
  }
}

/** The people this session may name: the directory for an administrator, the demo people, else nobody. */
export function usePeople(): { readonly people: readonly PersonRef[]; readonly nameOf: NameOf } {
  const { can, demoPeople, me } = useSession()
  const reads = demoPeople === undefined && can('org.grants')
  const users = useQuery(reads ? ['people'] : null, listUsers, { staleMs: 300_000 })
  const people = (demoPeople ?? users.data ?? NOBODY) as readonly PersonRef[]
  const known = useMemo(
    () => new Map([[me.id, me.displayName], ...people.map((p) => [p.id, p.displayName] as const)]),
    [people, me]
  )
  const nameOf = useCallback<NameOf>(
    (id, names) =>
      id === undefined
        ? 'Unknown person'
        : id.startsWith('system:')
          ? 'CoForms'
          : (names?.[id] ?? known.get(id) ?? 'Unknown person'),
    [known]
  )
  return { people, nameOf }
}
const NOBODY: readonly PersonRef[] = []

/** The name of a person, first from the names a read carries, then from the directory; never the id. */
export type NameOf = (id: string | undefined, names?: Readonly<Record<string, string>>) => string
