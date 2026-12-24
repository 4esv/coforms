// Issue #295, DE-4: the people of the demo organization, Harrowfield State
// University. The university and every person are made up. An address uses
// example.org, which no mail server accepts (RFC 2606).

/** The name of the demo organization. */
export const ORGANIZATION = 'Harrowfield State University'

/** One person as the demo data names them. The directory gives the real id. */
export type Person = {
  readonly key: string
  readonly displayName: string
  readonly title: string
  /** The key of the manager. A manager stands before their people in the list. */
  readonly manager?: string
}

const LIST = [
  { key: 'margaret', displayName: 'Margaret Ellison', title: 'President' },
  {
    key: 'daniel',
    displayName: 'Daniel Okonkwo',
    title: 'Provost and Vice President for Academic Affairs',
    manager: 'margaret',
  },
  {
    key: 'catherine',
    displayName: 'Catherine Brandt',
    title: 'Vice President for Finance and Administration',
    manager: 'margaret',
  },
  {
    key: 'robert',
    displayName: 'Robert Lindqvist',
    title: 'Director of Finance',
    manager: 'catherine',
  },
  {
    key: 'angela',
    displayName: 'Angela Whitfield',
    title: 'Director of Procurement Services',
    manager: 'catherine',
  },
  {
    key: 'james',
    displayName: 'James Caldwell',
    title: 'Senior Procurement Officer',
    manager: 'angela',
  },
  { key: 'nadia', displayName: 'Nadia Rahman', title: 'Procurement Officer', manager: 'angela' },
  { key: 'peter', displayName: 'Peter Kowalczyk', title: 'Buyer', manager: 'angela' },
  { key: 'linda', displayName: 'Linda Prescott', title: 'Contracts Specialist', manager: 'angela' },
  {
    key: 'thomas',
    displayName: 'Thomas Reyes',
    title: 'Accounts Payable Manager',
    manager: 'robert',
  },
  {
    key: 'susan',
    displayName: 'Susan Whitaker',
    title: 'Accounts Payable Specialist',
    manager: 'thomas',
  },
  {
    key: 'grace',
    displayName: 'Grace Adeleke',
    title: 'Vendor Records Specialist',
    manager: 'thomas',
  },
  {
    key: 'patricia',
    displayName: 'Patricia Nolan',
    title: 'Director of Human Resources',
    manager: 'catherine',
  },
  {
    key: 'kevin',
    displayName: 'Kevin Ostrowski',
    title: 'Human Resources Business Partner',
    manager: 'patricia',
  },
  {
    key: 'alicia',
    displayName: 'Alicia Moreno',
    title: 'Recruitment Coordinator',
    manager: 'patricia',
  },
  {
    key: 'rebecca',
    displayName: 'Rebecca Stein',
    title: 'Compensation Analyst',
    manager: 'patricia',
  },
  {
    key: 'helen',
    displayName: 'Helen Marchetti',
    title: 'Director of Research Administration',
    manager: 'daniel',
  },
  {
    key: 'samuel',
    displayName: 'Samuel Osei',
    title: 'Sponsored Programs Officer',
    manager: 'helen',
  },
  {
    key: 'emily',
    displayName: 'Emily Vasquez',
    title: 'Sponsored Programs Officer',
    manager: 'helen',
  },
  {
    key: 'julia',
    displayName: 'Julia Hartmann',
    title: 'Research Compliance Manager',
    manager: 'helen',
  },
  {
    key: 'michael',
    displayName: 'Michael Tanaka',
    title: 'Chief Information Security Officer',
    manager: 'catherine',
  },
  {
    key: 'priya',
    displayName: 'Priya Natarajan',
    title: 'Information Security Analyst',
    manager: 'michael',
  },
  {
    key: 'owen',
    displayName: 'Owen Fitzgerald',
    title: 'Identity and Access Engineer',
    manager: 'michael',
  },
  {
    key: 'laura',
    displayName: 'Laura Jennings',
    title: 'Director of Enterprise Applications',
    manager: 'catherine',
  },
  {
    key: 'eric',
    displayName: 'Eric Halvorsen',
    title: 'Workflow Platform Administrator',
    manager: 'laura',
  },
  {
    key: 'carlos',
    displayName: 'Carlos Mendoza',
    title: 'Director of Facilities Services',
    manager: 'catherine',
  },
  {
    key: 'denise',
    displayName: 'Denise Holloway',
    title: 'Work Control Coordinator',
    manager: 'carlos',
  },
  {
    key: 'gary',
    displayName: 'Gary Petersen',
    title: 'Building Trades Supervisor',
    manager: 'carlos',
  },
  {
    key: 'anita',
    displayName: 'Anita Desai',
    title: 'Environmental Health and Safety Specialist',
    manager: 'carlos',
  },
  {
    key: 'barbara',
    displayName: 'Barbara Lindgren',
    title: 'University Registrar',
    manager: 'daniel',
  },
  { key: 'steven', displayName: 'Steven Cho', title: 'Associate Registrar', manager: 'barbara' },
  {
    key: 'caroline',
    displayName: 'Caroline Hargrove',
    title: 'General Counsel',
    manager: 'margaret',
  },
  { key: 'joel', displayName: 'Joel Abernathy', title: 'Associate Counsel', manager: 'caroline' },
  {
    key: 'william',
    displayName: 'William Achterberg',
    title: 'Dean, College of Engineering',
    manager: 'daniel',
  },
  {
    key: 'diane',
    displayName: 'Diane Kaplan',
    title: 'Chair, Department of Civil Engineering',
    manager: 'william',
  },
  {
    key: 'rajesh',
    displayName: 'Rajesh Iyer',
    title: 'Chair, Department of Electrical Engineering',
    manager: 'william',
  },
  {
    key: 'monica',
    displayName: 'Monica Alvarez',
    title: 'Department Administrator, Civil Engineering',
    manager: 'diane',
  },
  {
    key: 'christopher',
    displayName: 'Christopher Dunn',
    title: 'Department Administrator, Electrical Engineering',
    manager: 'rajesh',
  },
  {
    key: 'wei',
    displayName: 'Wei Zhang',
    title: 'Associate Professor of Civil Engineering',
    manager: 'diane',
  },
  {
    key: 'sarah',
    displayName: 'Sarah Lindholm',
    title: 'Assistant Professor of Civil Engineering',
    manager: 'diane',
  },
  {
    key: 'hannah',
    displayName: 'Hannah Brooks',
    title: 'Laboratory Manager, Civil Engineering',
    manager: 'diane',
  },
  {
    key: 'vivian',
    displayName: 'Vivian Osborne',
    title: 'Dean, College of Arts and Sciences',
    manager: 'daniel',
  },
  {
    key: 'marcus',
    displayName: 'Marcus Delacroix',
    title: 'Chair, Department of Chemistry',
    manager: 'vivian',
  },
  {
    key: 'eleanor',
    displayName: 'Eleanor Whitcombe',
    title: 'Chair, Department of History',
    manager: 'vivian',
  },
  {
    key: 'teresa',
    displayName: 'Teresa Nguyen',
    title: 'Department Administrator, Chemistry',
    manager: 'marcus',
  },
  {
    key: 'paul',
    displayName: 'Paul Jankowski',
    title: 'Department Administrator, History',
    manager: 'eleanor',
  },
  { key: 'amara', displayName: 'Amara Diallo', title: 'Professor of Chemistry', manager: 'marcus' },
  {
    key: 'gregory',
    displayName: 'Gregory Stone',
    title: 'Assistant Professor of History',
    manager: 'eleanor',
  },
] as const satisfies readonly Person[]

/** The keys of the people. */
export type PersonKey = (typeof LIST)[number]['key']

/** Everyone, each after their manager. */
export const PEOPLE: readonly (Person & {
  readonly key: PersonKey
  readonly manager?: PersonKey
})[] = LIST

/** Who the first account of a demo installation is: a colleague of the administrator, in no team. */
export const FIRST_PERSON = { displayName: 'Naomi Ferris', title: 'Systems Administrator' } as const

/** The people that a visitor starts as, each with work of a different kind. */
export const MAIN_PEOPLE: readonly { readonly key: PersonKey; readonly does: string }[] = [
  { key: 'monica', does: 'Submits requests for a department' },
  { key: 'diane', does: 'Approves for a department' },
  { key: 'james', does: 'Works through the procurement queue' },
  { key: 'robert', does: 'Signs for finance' },
  { key: 'priya', does: 'Reviews information security' },
  { key: 'eric', does: 'Administers the platform' },
]

/** The person that a request of this person goes to first. */
export function managerOf(key: PersonKey): PersonKey | undefined {
  return PEOPLE.find((person) => person.key === key)?.manager
}

/** The teams, by the name that a step targets. */
export const TEAMS = {
  managers: [
    'margaret',
    'daniel',
    'catherine',
    'robert',
    'angela',
    'thomas',
    'patricia',
    'helen',
    'michael',
    'laura',
    'carlos',
    'barbara',
    'caroline',
    'william',
    'diane',
    'rajesh',
    'vivian',
    'marcus',
    'eleanor',
  ],
  procurement: ['james', 'nadia', 'peter', 'angela'],
  payables: ['thomas', 'susan', 'grace'],
  'human-resources': ['rebecca', 'kevin', 'patricia'],
  'research-administration': ['samuel', 'emily', 'helen'],
  'research-compliance': ['julia', 'helen'],
  'information-security': ['priya', 'michael'],
  'identity-management': ['owen', 'eric'],
  facilities: ['denise', 'gary', 'carlos'],
  'legal-affairs': ['joel', 'caroline'],
} as const satisfies Readonly<Record<string, readonly PersonKey[]>>

export type TeamKey = keyof typeof TEAMS

/** The directory groups. Everyone may start a form; a committee decides together. */
export const GROUPS = {
  staff: { name: 'Faculty and Staff', members: PEOPLE.map((person) => person.key) },
  contracts: {
    name: 'Contract Review Committee',
    members: ['robert', 'angela', 'michael', 'caroline'],
  },
  positions: {
    name: 'Position Control Committee',
    members: ['robert', 'patricia', 'daniel'],
  },
  conflicts: {
    name: 'Conflict of Interest Committee',
    members: ['helen', 'william', 'vivian', 'joel'],
  },
} as const satisfies Readonly<
  Record<string, { readonly name: string; readonly members: readonly PersonKey[] }>
>

export type GroupKey = keyof typeof GROUPS

/** Who builds the forms and keeps the teams: the platform administrator. */
export const STEWARD: PersonKey = 'eric'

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
