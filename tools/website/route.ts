// #266, WF-1, WF-2, DR-1: the travel form of the demo university on the landing
// page. It gives the answer of the engine's own dry run for a trip that the
// reader changes, in the words of the page and in the words of the terminal. It
// has no document and no clock of its own, so the build writes the first answer
// into the page and the tests read the same function.

import { dryRun } from '../../engine/dryrun.js'
import { travel } from '../../server/demo/flows/travel.js'
import { PEOPLE, type PersonKey, TEAMS } from '../../server/demo/people.js'

export const REGIONS = ['In state', 'Domestic', 'International'] as const

export type Trip = {
  readonly starter: string
  readonly region: string
  readonly total: number
}

/** Who may ask on the page: two people with a manager, and the president, who has none. */
export const STARTERS: readonly PersonKey[] = ['monica', 'christopher', 'margaret']
export const FIRST_TRIP: Trip = { starter: 'monica', region: 'International', total: 1450 }
/** The amounts on the page: two of them stand on either side of the limit. */
export const TOTALS = [400, 1450, 2000, 2050, 3200, 5800] as const
/** A place as the sentence on the page says it. */
export const PLACES: Readonly<Record<string, string>> = {
  'In state': 'in state',
  Domestic: 'out of state',
  International: 'abroad',
}

/** One step as the page shows it. `state` is what the reader sees at a glance. */
export type Stop = {
  readonly key: string
  readonly name: string
  readonly state: 'goes' | 'skipped' | 'nobody'
  readonly who: string
  readonly why: string
}

export const SLUG = travel.key
export const definition = travel.definition({
  user: (key: string) => key,
  team: (key: string) => key,
} as unknown as Parameters<typeof travel.definition>[0])

const person = (key: string) => PEOPLE.find((one) => one.key === key)
export const nameOf = (key: string): string => person(key)?.displayName ?? key
export const titleOf = (key: string): string => person(key)?.title ?? ''
export const money = (amount: number): string => `$${amount.toLocaleString('en-US')}`

/** What the engine answers for a trip. The time is fixed, so the answer never moves (I6). */
export function ask(trip: Trip) {
  return dryRun({
    definition,
    data: { region: trip.region, total: trip.total },
    actor: trip.starter,
    now: 0,
    resolve: (target) => {
      if ('starter' in target) return [trip.starter]
      if ('manager-of' in target) {
        const manager = person(trip.starter)?.manager
        return manager === undefined ? [] : [manager]
      }
      if ('team' in target) return TEAMS[target.team as keyof typeof TEAMS] ?? []
      return 'user' in target ? [target.user] : []
    },
  })
}

const NAMES: Readonly<Record<string, string>> = {
  request: 'Request',
  manager_approval: 'Manager approval',
  export_control_review: 'Export control review',
  cost_review: 'Cost review',
}

function whyOf(key: string, trip: Trip): string {
  if (key === 'request') return titleOf(trip.starter)
  if (key === 'manager_approval') return `The manager of ${nameOf(trip.starter)}`
  if (key === 'export_control_review')
    return 'Research compliance, because the trip leaves the country'
  return `Accounts Payable, because ${money(trip.total)} is above $2,000`
}

function skippedOf(key: string, trip: Trip): string {
  return key === 'cost_review'
    ? `Not needed: ${money(trip.total)} is within $2,000`
    : 'Not needed: the trip stays in the country'
}

/** The steps of the form in order, each with who gets it and why, or why nobody has to. */
export function stopsOf(trip: Trip): readonly Stop[] {
  const answer = ask(trip)
  return definition.steps.map(({ key }): Stop => {
    const name = NAMES[key] ?? key
    if (answer.route.skipped.some((one) => one.step === key)) {
      return { key, name, state: 'skipped', who: '', why: skippedOf(key, trip) }
    }
    const members = answer.assignees.find((one) => one.step === key)?.members ?? []
    if (members.length === 0) {
      const why = `${nameOf(trip.starter)} has no manager, so the owner of the form gets an email and assigns it`
      return { key, name, state: 'nobody', who: 'Nobody yet', why }
    }
    return { key, name, state: 'goes', who: members.map(nameOf).join(', '), why: whyOf(key, trip) }
  })
}

/** One sentence for a person who hears the page. */
export function summaryOf(trip: Trip): string {
  const stops = stopsOf(trip)
  const goes = stops.filter((stop) => stop.state !== 'skipped')
  return `This trip takes ${goes.length} of ${stops.length} steps: ${goes.map((stop) => stop.name).join(', ')}.`
}

const CONDITIONS: Readonly<Record<string, string>> = {
  export_control_review: 'skipped when region != "International"',
  cost_review: 'skipped when total <= 2000',
}

/** The first lines of the answer as `coforms flow dry-run` prints them. The site test holds the two together. */
export function terminalLines(
  answer: ReturnType<typeof ask>,
  starter: string,
  name: (id: string) => string = nameOf
): string {
  const rows = answer.assignees.map((entry) => {
    const [[kind, value]] = Object.entries(entry.target) as [string, string][]
    const target = kind === 'starter' ? kind : `${kind}:${value}`
    return [entry.step, target, entry.members.map(name).join(', ') || 'nobody (Unroutable)']
  })
  const { skipped } = answer.route
  const wide = [0, 1].map((column) =>
    Math.max(...rows.map((row) => row[column].length), ...skipped.map((one) => one.step.length))
  )
  return [
    `${SLUG} version 2, as ${starter}`,
    ...rows.map(
      ([step, target, who]) => `  ${step.padEnd(wide[0])}  ${target.padEnd(wide[1])}  ${who}`
    ),
    ...skipped.map((one) => `  ${one.step.padEnd(wide[0])}  ${CONDITIONS[one.step]}`),
  ].join('\n')
}
export const terminalOf = (trip: Trip): string => terminalLines(ask(trip), nameOf(trip.starter))
