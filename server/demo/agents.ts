// S19, DE-4, AG-1, AG-4: the agents of three people of the demo, and what they
// propose. Each one looks at the answers that its person sees and follows a few
// plain rules, as a small program of an office would. The replay lets the engine
// check every proposal, so none names an outcome or a field that is not there.

import type { JsonValue } from '../../engine/definition.js'
import type { PreparedReason } from '../../engine/prepare.js'
import type { FlowKey } from './flows/index.js'
import { TRAVEL_LIMIT } from './flows/travel.js'
import type { PersonKey } from './people.js'
import type { Moment } from './script.js'

export type DemoAgent = {
  readonly person: PersonKey
  readonly name: string
  readonly flows: readonly FlowKey[]
  readonly made: Moment
}

export const DEMO_AGENTS: readonly DemoAgent[] = [
  { person: 'diane', name: 'Desk helper', flows: ['purchase', 'travel'], made: [14, '09:12'] },
  { person: 'james', name: 'Purchase checker', flows: ['purchase'], made: [12, '10:34'] },
  { person: 'priya', name: 'Security reader', flows: ['access', 'purchase'], made: [11, '13:47'] },
]

/** When the agents last went through what waits, and how many each prepared then. */
export const AGENT_RUN: Moment = [1, '16:50']
export const PER_RUN = 4

/** The decisions of the last days that an agent had prepared, and the turns that the person changed. */
export const DECIDED = 5
export const CHANGED: ReadonlySet<number> = new Set([1, 3])
export const DECIDED_SINCE = 7

export type Proposal = {
  /** The part of the step that it is for (WF-6). */
  readonly part?: string
  readonly outcome: string
  readonly comment?: string
  readonly because: readonly PreparedReason[]
  readonly values?: Readonly<Record<string, JsonValue>>
}

type Values = Readonly<Record<string, JsonValue>>

const dollars = (amount: number): string =>
  `$${amount.toLocaleString('en-US', { minimumFractionDigits: amount % 1 === 0 ? 0 : 2 })}`
const number = (value: JsonValue | undefined): number => (typeof value === 'number' ? value : 0)

const CODES: Readonly<Record<string, string>> = {
  'Delmarch Computing': '2100 Computer hardware',
  'Lysander Data Services': '2200 Software and subscriptions',
  'Larkmoor Mechanical Services': '5100 Maintenance and repair',
  'Corvane Instruments': '1100 Laboratory equipment',
  'Ostrander Test Systems': '1100 Laboratory equipment',
}

/** Whether the lines of a purchase give its total. */
function linesFit({ lines, total }: Values): boolean {
  const sum = (Array.isArray(lines) ? lines : []).reduce<number>((held, line) => {
    const { quantity, unit_price } = line as Values
    return held + number(quantity) * number(unit_price)
  }, 0)
  return Math.abs(sum - number(total)) < 0.01
}

function purchase(step: string, values: Values, part?: string): Proposal | undefined {
  const because = [{ field: 'total' }, { field: 'vendor_status' }, { field: 'business_purpose' }]
  const total = dollars(number(values.total))
  const sum = linesFit(values) ? `The lines add up to ${total}` : `The total is ${total}`
  const active = values.vendor_status === 'Active vendor'
  if (step === 'department_approval') {
    return {
      outcome: 'approve',
      comment: `${sum}, and the purpose names who needs it${active ? '. The vendor is active' : ''}.`,
      because,
    }
  }
  if (step === 'specialist_review' && part === 'information_security') {
    return {
      part,
      outcome: 'approve',
      comment:
        'It fits the security policy as it is described. Tell us before it joins the network.',
      because: [{ field: 'commodity_code' }, { field: 'lines' }, { field: 'delivery_location' }],
    }
  }
  if (step !== 'procurement_review') return undefined
  if (!active) {
    return {
      outcome: 'send_back',
      comment: 'The vendor is new. It needs an approved vendor record before an order.',
      because: [{ field: 'vendor_status' }, { field: 'vendor_name' }],
    }
  }
  return {
    outcome: 'approve',
    comment: `${sum}. The vendor is active.`,
    because: [{ field: 'total' }, { field: 'vendor_status' }, { field: 'lines' }],
    values: { commodity_code: CODES[String(values.vendor_name)] ?? '1200 Laboratory supplies' },
  }
}

function travel(step: string, values: Values): Proposal | undefined {
  if (step !== 'manager_approval') return undefined
  const below =
    number(values.total) <= TRAVEL_LIMIT
      ? { text: 'Below the limit where finance decides too' }
      : { field: 'fund_type' }
  return {
    outcome: 'approve',
    comment: `The trip costs ${dollars(number(values.total))}, and the purpose fits the department.`,
    because: [{ field: 'total' }, { field: 'purpose' }, below],
  }
}

function access(step: string, values: Values): Proposal | undefined {
  if (step !== 'security_review') return undefined
  const because = [
    { field: 'access_level' },
    { field: 'classification' },
    ...(values.duration === 'Temporary' ? [{ field: 'expires_on' }] : [{ field: 'duration' }]),
    { field: 'business_need' },
  ]
  if (values.access_level === 'Administrator') {
    return {
      outcome: 'escalate',
      comment: 'Administrator access is for the CISO to decide.',
      because,
      values: { least_privilege: 'Reduced access recommended' },
    }
  }
  const strict = ['Confidential', 'Restricted'].includes(String(values.classification))
  return {
    outcome: strict ? 'approve_with_conditions' : 'approve',
    comment: strict
      ? 'The level fits the work. Review the access again in six months.'
      : 'The level fits the work, and the training is complete.',
    because,
    values: { least_privilege: 'Access level is appropriate' },
  }
}

type Rule = (step: string, values: Values, part?: string) => Proposal | undefined
const RULES: Partial<Record<FlowKey, Rule>> = {
  purchase,
  travel,
  access,
}

/** What an agent proposes for a request at a step, or a part of it; undefined where it has no rule. */
export const proposalFor = (
  flow: FlowKey,
  step: string,
  values: Values,
  part?: string
): Proposal | undefined => RULES[flow]?.(step, values, part)
