// Issue #295, DE-4: the people of the demo organization, the Merrowbank
// Science Museum. The museum, the town and every person are made up. An address
// uses example.org, which no mail server accepts (RFC 2606).

/** The name of the demo organization. */
export const ORGANIZATION = 'Merrowbank Science Museum'

/** One person as the demo data names them. The directory gives the real id. */
export type Person = {
  readonly key: string
  readonly displayName: string
  readonly title: string
  /** The key of the manager. A manager stands before their people in the list. */
  readonly manager?: PersonKey
}

/** The keys of the people. */
export type PersonKey =
  | 'ingrid'
  | 'marcus'
  | 'rosalind'
  | 'tomasz'
  | 'priyanka'
  | 'dilys'
  | 'owen'
  | 'yusuf'
  | 'hana'
  | 'leilani'
  | 'beatriz'
  | 'kofi'
  | 'arjun'

export const PEOPLE: readonly (Person & { readonly key: PersonKey })[] = [
  { key: 'ingrid', displayName: 'Ingrid Solheim', title: 'Director' },
  {
    key: 'marcus',
    displayName: 'Marcus Adeyemi',
    title: 'Head of Exhibits and Collections',
    manager: 'ingrid',
  },
  { key: 'rosalind', displayName: 'Rosalind Pike', title: 'Head of Finance', manager: 'ingrid' },
  {
    key: 'tomasz',
    displayName: 'Tomasz Zielinski',
    title: 'Head of Facilities and Safety',
    manager: 'ingrid',
  },
  {
    key: 'priyanka',
    displayName: 'Priyanka Deshmukh',
    title: 'Head of Learning and Visitors',
    manager: 'ingrid',
  },
  { key: 'dilys', displayName: 'Dilys Morgan', title: 'Office Manager', manager: 'ingrid' },
  {
    key: 'owen',
    displayName: 'Owen Trask',
    title: 'Visitor Services Supervisor',
    manager: 'priyanka',
  },
  { key: 'yusuf', displayName: 'Yusuf Karaca', title: 'Exhibit Designer', manager: 'marcus' },
  {
    key: 'hana',
    displayName: 'Hana Watabe',
    title: 'Curator of Earth Sciences',
    manager: 'marcus',
  },
  {
    key: 'leilani',
    displayName: 'Leilani Kahale',
    title: 'Schools Programme Officer',
    manager: 'priyanka',
  },
  {
    key: 'beatriz',
    displayName: 'Beatriz Navarro',
    title: 'Finance Officer',
    manager: 'rosalind',
  },
  { key: 'kofi', displayName: 'Kofi Mensah', title: 'Workshop Technician', manager: 'tomasz' },
  { key: 'arjun', displayName: 'Arjun Pillai', title: 'Front of House Assistant', manager: 'owen' },
]

/** The teams, by the name that a step targets. */
export const TEAMS = {
  managers: ['ingrid', 'marcus', 'rosalind', 'tomasz', 'priyanka', 'owen'],
  finance: ['beatriz', 'rosalind'],
  facilities: ['kofi', 'tomasz'],
  exhibits: ['marcus', 'yusuf', 'hana'],
} as const satisfies Readonly<Record<string, readonly PersonKey[]>>

export type TeamKey = keyof typeof TEAMS

/** The directory groups. Everyone may start a flow; the committee decides on exhibits. */
export const GROUPS = {
  staff: { name: 'All Staff', members: PEOPLE.map((person) => person.key) },
  committee: { name: 'Exhibits Committee', members: ['hana', 'priyanka', 'tomasz', 'rosalind'] },
} as const satisfies Readonly<
  Record<string, { readonly name: string; readonly members: readonly PersonKey[] }>
>

export type GroupKey = keyof typeof GROUPS

/** Who builds the flows and keeps the teams: the office manager. */
export const STEWARD: PersonKey = 'dilys'

/** The mail address of a person, with a suffix when the directory already holds the plain one. */
export function addressOf(person: Person, suffix = ''): string {
  return `${person.displayName.toLowerCase().replaceAll(' ', '.')}${suffix}@example.org`
}

/** The real ids and names of one seed run, for the definitions and the history. */
export type Cast = {
  readonly user: (key: PersonKey) => string
  readonly team: (key: TeamKey) => string
  readonly group: (key: GroupKey) => string
}
