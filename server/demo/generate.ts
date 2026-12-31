// Issue #295, DE-4: most of the demo history. Each row of the catalog
// (catalog.ts) becomes one request, and this module decides what people did
// with it: how long each step took, who took it, what came back, what was
// refused and what still waits. The numbers come from a fixed seed, so the
// same day gives the same history (I6).

import type { JsonValue } from '../../engine/definition.js'
import {
  ACCESS,
  ANNUAL,
  CONTRACTS,
  DISCLOSURES,
  EXCEPTIONS,
  NEW_VENDORS,
  POSITIONS,
  PROPOSALS,
  PURCHASES,
  TRIPS,
  VENDORS,
  WORK,
} from './catalog.js'
import { SYSTEMS } from './flows/access.js'
import { COMMITTEE_LIMIT, SIGNATORY_LIMIT } from './flows/contract.js'
import { BUILDINGS } from './flows/facilities.js'
import { FLOWS, type FlowKey } from './flows/index.js'
import { ARTS_AND_SCIENCES, ENGINEERING } from './flows/parts.js'
import { EXECUTIVE_LIMIT, FINANCE_LIMIT, INSTALLED, NETWORKED } from './flows/purchase.js'
import { FIRST_TRAVEL_LIMIT, TRAVEL_LIMIT } from './flows/travel.js'
import { SPEND_LIMIT } from './flows/vendor.js'
import { GROUPS, managerOf, PEOPLE, type PersonKey, TEAMS } from './people.js'
import { PHRASES, type PhraseKind, TALKS } from './phrases.js'
import { type Act, type Facts, type Moment, SECOND_VERSION, type Story, timeOf } from './script.js'
import { markOf } from './signatures.js'

/** One working day in minutes, from ten past eight. */
const DAY = 540
const OPENS = 8 * 60 + 10

/** The oldest request, in workdays. */
const OLDEST = 131

type Chance = {
  /** A number from 0 up to 1. */
  readonly next: () => number
  readonly between: (low: number, high: number) => number
  readonly pick: <T>(list: readonly T[]) => T
}

function chanceOf(seed: number): Chance {
  let state = seed
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    next,
    between: (low, high) => low + Math.floor(next() * (high - low + 1)),
    pick: (list) => list[Math.floor(next() * list.length)] as (typeof list)[number],
  }
}

type Data = Readonly<Record<string, JsonValue>>

/** The values of a step or a form, with the workday on which they are written. */
type Fill = (facts: Facts, day: number) => Data

/** One part of a step, and who decides for it. */
type Part = { readonly key: string; readonly who: readonly PersonKey[] }

/** One step that a request goes through. */
type Stage = {
  readonly step: string
  /** Who can take it, the likeliest first; `votes` of them decide when it is set. */
  readonly who: readonly PersonKey[]
  readonly votes?: number
  /** The parts of the step that decide side by side, with the people of each (WF-6). */
  readonly parts?: readonly Part[]
  readonly outcome: string
  readonly fill?: (by: PersonKey) => Fill
  /** The usual wait in workdays. */
  readonly wait: number
  /** A person who may refuse it, return it, or approve it with conditions. */
  readonly reject?: true
  readonly returns?: true
  readonly conditions?: true
  /** The idle minutes after which a colleague may take it over. */
  readonly takeover?: number
}

/** One request before anything happens to it. */
type Draft = {
  readonly flow: FlowKey
  readonly by: PersonKey
  readonly subject: string
  readonly values: Fill
  readonly stages: (limits: { readonly travel: number }) => readonly Stage[]
  /** What the comments name: the vendor or the other party, and an amount. */
  readonly party: string
  readonly amount: number
  /** A purchase of something that is delivered and that lasts. */
  readonly goods?: boolean
  /** The signature under the form, which only a submit can hold. */
  readonly signed?: Fill
  /** What changes in the form when it comes back. */
  readonly corrected?: Fill
}

const departmentOf: Partial<Record<PersonKey, string>> = {
  monica: 'Civil Engineering',
  diane: 'Civil Engineering',
  wei: 'Civil Engineering',
  sarah: 'Civil Engineering',
  hannah: 'Civil Engineering',
  christopher: 'Electrical Engineering',
  rajesh: 'Electrical Engineering',
  teresa: 'Chemistry',
  amara: 'Chemistry',
  marcus: 'Chemistry',
  paul: 'History',
  gregory: 'History',
  eleanor: 'History',
  steven: 'Registrar',
  barbara: 'Registrar',
  alicia: 'Human Resources',
  kevin: 'Human Resources',
  rebecca: 'Human Resources',
  gary: 'Facilities Services',
  carlos: 'Facilities Services',
  denise: 'Facilities Services',
  anita: 'Facilities Services',
  owen: 'Information Security',
  priya: 'Information Security',
  eric: 'Enterprise Applications',
  laura: 'Enterprise Applications',
  samuel: 'Research Administration',
  emily: 'Research Administration',
  julia: 'Research Administration',
  grace: 'Accounts Payable',
  susan: 'Accounts Payable',
  thomas: 'Accounts Payable',
  robert: 'Accounts Payable',
  joel: 'Legal Affairs',
}

/** The department of a person. Whoever has no other works in procurement. */
export const homeOf = (key: PersonKey): string => departmentOf[key] ?? 'Procurement Services'

const COST_CENTERS: Readonly<Record<string, string>> = {
  'Civil Engineering': '20-4110',
  'Electrical Engineering': '20-4120',
  Chemistry: '30-5210',
  History: '30-5340',
  'Accounts Payable': '70-1020',
  'Enterprise Applications': '72-1400',
  'Facilities Services': '75-2000',
  'Human Resources': '71-1100',
  'Information Security': '72-1500',
  'Legal Affairs': '73-1000',
  'Procurement Services': '70-1050',
  Registrar: '40-1200',
  'Research Administration': '45-1300',
}
export const costCenterOf = (key: PersonKey): string => COST_CENTERS[homeOf(key)] ?? '70-1000'

const mailbox = (name: string): string =>
  `${name
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .trim()
    .replaceAll(/ +/g, '-')}@example.org`
const fileOf = (text: string, end: string): string =>
  `${text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .split(/ +/)
    .slice(0, 4)
    .join('-')}-${end}.pdf`
const planOf = (building: number, room: string): string =>
  fileOf(`${BUILDINGS[building]} ${room}`, 'floor-plan').replace(/pdf$/, 'png')
const nameOf = (key: PersonKey): string =>
  PEOPLE.find((person) => person.key === key)?.displayName ?? key
export const dollars = (amount: number): string =>
  `$${amount.toLocaleString('en-US', { minimumFractionDigits: amount % 1 === 0 ? 0 : 2 })}`

const except = (team: readonly PersonKey[], person: PersonKey): readonly PersonKey[] =>
  team.filter((each) => each !== person)
const has = (list: readonly string[], value: string): boolean => list.includes(value)

/** The step of the manager of the person who asks. */
function manager(by: PersonKey, step: string, wait: number, more: Partial<Stage> = {}): Stage {
  const who = managerOf(by) ?? 'margaret'
  return { step, who: [who], outcome: 'approve', wait, reject: true, returns: true, ...more }
}

/** The step of the dean, when a college asks. */
function dean(by: PersonKey, signed: boolean): readonly Stage[] {
  const home = homeOf(by)
  const college = has(ENGINEERING, home)
    ? (['dean_of_engineering', 'william'] as const)
    : has(ARTS_AND_SCIENCES, home)
      ? (['dean_of_arts_and_sciences', 'vivian'] as const)
      : undefined
  if (college === undefined) return []
  const [step, who] = college
  const fill = (person: PersonKey) => () => ({ [`${step}_signature`]: markOf(person) })
  return [{ step, who: [who], outcome: 'approve', wait: 1.6, ...(signed ? { fill } : {}) }]
}

/** The offices that check a large purchase side by side; none when it concerns none of them. */
function specialists(by: PersonKey, code: string, funded: boolean): readonly Stage[] {
  const parts: readonly (Part | false)[] = [
    NETWORKED.some((each) => each.startsWith(code.slice(0, 4))) && {
      key: 'information_security',
      who: except(TEAMS['information-security'], by),
    },
    funded && { key: 'sponsored_programs', who: except(TEAMS['research-administration'], by) },
    INSTALLED.some((each) => each.startsWith(code.slice(0, 4))) && {
      key: 'installation',
      who: except(TEAMS.facilities, by),
    },
  ]
  const applying = parts.filter((part) => part !== false)
  if (applying.length === 0) return []
  return [
    {
      step: 'specialist_review',
      who: applying.flatMap(({ who }) => who),
      parts: applying,
      outcome: 'approve',
      wait: 1.8,
      reject: true,
      returns: true,
    },
  ]
}

/** Every request of the catalog, in the order of the catalog. */
function drafts(chance: Chance): readonly Draft[] {
  let order = 48_120
  let workOrder = 77_410
  const all: Draft[] = []

  for (const [by, title, vendor, code, lines, purpose] of PURCHASES) {
    const goods = lines.reduce((sum, [, price, quantity]) => sum + price * quantity, 0)
    const freight = goods > 3000 && !/^(2200|4100|5100)/.test(code) ? 45 + (goods % 400) : 0
    const total = Math.round((goods + freight) * 100) / 100
    const funded = has(['wei', 'sarah', 'amara', 'samuel', 'gregory'], by)
    const fund = funded
      ? 'Sponsored project'
      : total > 60_000 || by === 'gary'
        ? 'Capital project'
        : chance.next() < 0.12
          ? 'Gift or endowment'
          : 'Department operating budget'
    const sole = /only|names the specification|no replacement parts/.test(purpose)
    const sourcing = sole
      ? 'Sole source'
      : total > 5000 && chance.next() < 0.45
        ? 'Competitive quotations'
        : chance.next() < 0.6
          ? 'University contract'
          : 'Competitive quotations'
    const lead = chance.between(15, 40)
    order += chance.between(1, 9)
    const po = `PO-${order}`
    const award = `${chance.pick(['NIR', 'CER', 'NMS', 'STP'])}-${chance.between(21000, 28999)}`
    const items = [
      ...lines.map(([description, unit_price, quantity]) => ({
        description,
        quantity,
        unit_price,
      })),
      ...(freight > 0
        ? [{ description: 'Freight and handling', quantity: 1, unit_price: total - goods }]
        : []),
    ]
    all.push({
      flow: 'purchase',
      by,
      subject: title,
      party: VENDORS[vendor],
      amount: total,
      goods: /^(1100|2100|3100)/.test(code),
      values: (x, day) => ({
        title,
        department: homeOf(by),
        needed_by: x.date(lead - day),
        delivery_location:
          by === 'gary' || by === 'denise' ? 'Central Receiving, dock 2' : place(by),
        vendor_name: VENDORS[vendor],
        vendor_status: 'Active vendor',
        vendor_email: mailbox(`orders ${VENDORS[vendor]}`),
        lines: items,
        total,
        fund_type: fund,
        cost_center: funded ? `${costCenterOf(by)}-P${award.slice(4)}` : costCenterOf(by),
        ...(funded ? { award_number: award } : {}),
        business_purpose: purpose,
        sourcing,
        ...(sole
          ? { sole_source_reason: `${VENDORS[vendor]} is the only source for the specification.` }
          : {}),
        quotations: fileOf(
          VENDORS[vendor],
          sourcing === 'University contract' ? 'prices' : 'quote'
        ),
      }),
      corrected: () => ({ quotations: fileOf(VENDORS[vendor], 'quote-revised') }),
      stages: () => [
        manager(by, 'department_approval', 1.1),
        {
          step: 'procurement_review',
          who: except(TEAMS.procurement, by),
          outcome: 'approve',
          wait: 1.9,
          reject: true,
          returns: true,
          takeover: 240,
          fill: () => () => ({ commodity_code: code }),
        },
        ...(total > FINANCE_LIMIT
          ? [
              {
                step: 'finance_approval',
                who: ['robert'],
                outcome: 'approve',
                wait: 1.5,
                reject: true,
                returns: true,
                conditions: true,
                fill: () => () => ({ budget_verified: true, finance_signature: markOf('robert') }),
              } as const satisfies Stage,
              ...specialists(by, code, funded),
            ]
          : []),
        ...(total > EXECUTIVE_LIMIT
          ? [
              {
                step: 'executive_approval',
                who: ['catherine'],
                outcome: 'approve',
                wait: 2.2,
                fill: () => () => ({ executive_signature: markOf('catherine') }),
              } as const satisfies Stage,
            ]
          : []),
        {
          step: 'purchase_order',
          who: except(TEAMS.procurement, by),
          outcome: 'issue',
          wait: 0.7,
          fill: () => (x, day) => ({ po_number: po, expected_delivery: x.date(12 - day) }),
        },
      ],
    })
  }

  for (const [by, event, city, region, purpose, days, fare, fee] of TRIPS) {
    const abroad = region !== 'In state' && region !== 'Domestic'
    const lodging = (days - 1) * (region === 'In state' ? 118 : abroad ? 192 : 164)
    const meals = days * (region === 'In state' ? 46 : abroad ? 88 : 68)
    const total = fare + lodging + meals + fee
    const lead = chance.between(14, 45)
    const card = chance.next() < 0.7
    const cover = chance.pick(TEAMS.managers.filter((each) => each !== by))
    all.push({
      flow: 'travel',
      by,
      subject: event,
      party: city,
      amount: total,
      values: (x, day) => ({
        trip: event,
        department: homeOf(by),
        destination: city,
        region: abroad ? 'International' : region,
        ...(abroad
          ? {
              country: region,
              carries_equipment: by === 'wei' ? 'yes' : 'no',
              emergency_contact: 'University travel assistance line',
              emergency_phone: '+1 555 010 0143',
            }
          : {}),
        departs: x.date(lead - day),
        returns: x.date(lead - day + days - 1),
        purpose,
        airfare: fare,
        lodging,
        meals,
        registration: fee,
        total,
        payment: card ? 'University travel card' : 'Reimbursement',
        fund_type:
          by === 'wei' || by === 'amara' ? 'Sponsored project' : 'Department operating budget',
        cost_center: costCenterOf(by),
        // Who pays a registration has the agenda of an event; the others have their route.
        itinerary: fileOf(`${city} ${event}`, fee > 0 ? 'agenda' : 'itinerary'),
      }),
      corrected: () => ({ itinerary: fileOf(`${city} ${event}`, 'itinerary-revised') }),
      stages: ({ travel }) => [
        manager(by, 'manager_approval', 1.2, {
          fill: (who) => () => ({ coverage: nameOf(cover === who ? by : cover) }),
        }),
        ...(abroad
          ? [
              {
                step: 'export_control_review',
                who: except(TEAMS['research-compliance'], by),
                outcome: 'approve',
                wait: 2.1,
                returns: true,
                fill: () => () => ({
                  screening_done: true,
                  compliance_note: `No license is required for ${region}. Register the trip with the travel assistance line.`,
                }),
              } as const satisfies Stage,
            ]
          : []),
        ...(total > travel
          ? [
              {
                step: 'cost_review',
                who: except(TEAMS.payables, by),
                outcome: 'approve',
                wait: 2.4,
                reject: true,
                returns: true,
                takeover: 240,
                fill: () => () => ({ approved_amount: total }),
              } as const satisfies Stage,
            ]
          : []),
      ],
    })
  }

  for (const [by, summary, building, room, category, trade, description, note] of WORK) {
    const paid =
      /Additional outlets|Relocation|Shelving|Repainting|Dedicated|partition|insulation|new server/.test(
        summary
      )
    const urgent =
      category === 'Safety equipment'
        ? 'Safety concern'
        : chance.pick(['Routine', 'Routine', 'Urgent'])
    workOrder += chance.between(2, 17)
    const number = `WO-${workOrder}`
    const estimate = chance.between(3, 48) * 45
    const hours = chance.between(2, 26) / 2
    const lead = chance.between(3, 12)
    all.push({
      flow: 'facilities',
      by,
      subject: summary,
      party: `${BUILDINGS[building]}, ${room}`,
      amount: estimate,
      values: () => ({
        summary,
        department: homeOf(by),
        building: BUILDINGS[building] ?? BUILDINGS[0],
        room,
        category,
        priority: urgent,
        description,
        access_times:
          chanceOf(summary.length * 97).next() < 0.5 ? ['Mornings'] : ['Mornings', 'Afternoons'],
        site_phone: `+1 555 010 0${100 + ((summary.length * 7) % 90)}`,
        chargeable: paid ? 'yes' : 'no',
        ...(paid ? { cost_center: costCenterOf(by) } : {}),
        ...(paid || urgent !== 'Routine' ? { photo: planOf(building, room) } : {}),
      }),
      corrected: () => ({ photo: fileOf(summary, 'photographs') }),
      stages: () => [
        {
          step: 'assignment',
          who: except(TEAMS.facilities, by),
          outcome: 'assign',
          wait: 0.8,
          reject: true,
          returns: true,
          takeover: 120,
          fill: () => (x, day) => ({
            work_order: number,
            trade,
            scheduled_for: x.date(lead - day),
            estimate,
          }),
        },
        ...(paid ? [manager(by, 'cost_approval', 1.3)] : []),
        {
          step: 'work',
          who: except(['gary', 'denise', 'carlos'], by),
          outcome: 'complete',
          wait: 4.6,
          fill: () => (x, day) => ({
            completed_on: x.date(-day),
            labor_hours: hours,
            completion_note: note,
          }),
        },
        {
          step: 'confirmation',
          who: [by],
          outcome: 'confirm',
          wait: 1.4,
          fill: () => () => ({ satisfaction: 'Resolved' }),
        },
      ],
    })
  }

  const stewards = ['barbara', 'robert', 'patricia', 'helen', 'linda', 'robert'] as const
  for (const [by, person, summary, system, level, classification, need, months] of ACCESS) {
    const steward = stewards[system] ?? 'robert'
    const role = `${(SYSTEMS[system] ?? '').split(' ')[0].toUpperCase().slice(0, 4)}-${level === 'Read only' ? 'VIEW' : level === 'Administrator' ? 'ADMIN' : 'USER'}-${100 + all.length}`
    all.push({
      flow: 'access',
      by,
      subject: summary,
      party: SYSTEMS[system] ?? SYSTEMS[0],
      amount: 0,
      values: (x, day) => ({
        summary,
        access_for: x.id(person),
        department: homeOf(person),
        system: SYSTEMS[system] ?? SYSTEMS[0],
        access_level: level,
        data_owner: x.id(steward),
        business_need: need,
        classification,
        duration: months === 0 ? 'Permanent' : 'Temporary',
        ...(months === 0 ? {} : { expires_on: x.date(months * 21 - day) }),
        training_complete: true,
      }),
      corrected: () => ({
        business_need: `${need} The scope is limited to the records of the department.`,
      }),
      stages: () => [
        manager(by, 'manager_approval', 0.7),
        {
          step: 'data_owner_approval',
          who: [steward],
          outcome: 'approve',
          wait: 1.3,
          returns: true,
          reject: true,
        },
        {
          step: 'security_review',
          who: except(TEAMS['information-security'], by),
          outcome: 'approve',
          wait: 1.8,
          reject: true,
          returns: true,
          conditions: true,
          takeover: 240,
          fill: () => () => ({ least_privilege: 'Access level is appropriate' }),
        },
        ...(level === 'Administrator'
          ? [
              {
                step: 'ciso_approval',
                who: ['michael'],
                outcome: 'approve',
                wait: 1.2,
              } as const satisfies Stage,
            ]
          : []),
        {
          step: 'provisioning',
          who: except(TEAMS['identity-management'], by),
          outcome: 'complete',
          wait: 0.6,
          fill: () => (x, day) => ({ role_assigned: role, review_date: x.date(125 - day) }),
        },
      ],
    })
  }

  for (const [by, name, entity, address, country, contact, services, spend, data] of NEW_VENDORS) {
    const record = `V-${20_400 + all.length * 3}`
    const terms = spend > 60_000 ? 'Net 45' : 'Net 30'
    all.push({
      flow: 'vendor',
      by,
      subject: name,
      party: name,
      amount: spend,
      values: () => ({
        legal_name: name,
        vendor_type: entity,
        registered_address: address,
        country,
        contact_name: contact,
        contact_email: mailbox(name),
        contact_phone: `+1 555 010 0${110 + ((name.length * 11) % 80)}`,
        department: homeOf(by),
        services,
        annual_spend: spend,
        handles_data: data.length > 0 ? 'yes' : 'no',
        ...(data.length > 0
          ? { data_types: data, security_questionnaire: fileOf(name, 'security-questionnaire') }
          : {}),
        tax_form: fileOf(name, 'tax-form'),
        insurance_certificate: fileOf(name, 'insurance'),
      }),
      corrected: () => ({ tax_form: fileOf(name, 'tax-form-signed') }),
      stages: () => [
        {
          step: 'vendor_screening',
          who: except(['grace', 'susan', 'thomas'], by),
          outcome: 'approve',
          wait: 1.6,
          reject: true,
          returns: true,
          takeover: 240,
          fill: () => () => ({
            tax_form_verified: true,
            sanctions_result: 'No match',
            duplicate_check: 'No duplicate',
          }),
        },
        ...(data.length > 0
          ? [
              {
                step: 'security_review',
                who: TEAMS['information-security'],
                outcome: 'approve',
                wait: 3.4,
                returns: true,
                conditions: true,
                takeover: 480,
                fill: () => () => ({
                  vendor_risk: data.length > 1 ? 'Moderate' : 'Low',
                  security_findings: `${name} encrypts data in transit and at rest and reports incidents within 72 hours.`,
                }),
              } as const satisfies Stage,
            ]
          : []),
        ...(spend > SPEND_LIMIT
          ? [
              {
                step: 'procurement_approval',
                who: ['angela'],
                outcome: 'approve',
                wait: 1.4,
                reject: true,
              } as const satisfies Stage,
            ]
          : []),
        {
          step: 'vendor_record',
          who: except(['grace', 'susan'], by),
          outcome: 'activate',
          wait: 1.1,
          fill: () => () => ({ vendor_number: record, payment_terms: terms, bank_verified: true }),
        },
      ],
    })
  }

  for (const [by, title, counterparty, type, value, months, data, issue] of CONTRACTS) {
    const risk = value > 250_000 ? 'Moderate' : 'Low'
    all.push({
      flow: 'contract',
      by,
      subject: title,
      party: counterparty,
      amount: value,
      values: (x, day) => ({
        agreement_title: title,
        counterparty,
        department: homeOf(by),
        agreement_type: type,
        value,
        term_start: x.date(30 - day),
        term_end: x.date(30 - day + months * 21),
        auto_renewal: months >= 36 ? 'yes' : 'no',
        ...(months >= 36 ? { notice_days: 90 } : {}),
        shares_data: data ? 'yes' : 'no',
        paper: value > 100_000 ? 'University' : 'Counterparty',
        known_issues: issue,
        draft: fileOf(title, 'draft'),
        contract_manager: x.id(by),
      }),
      corrected: () => ({ draft: fileOf(title, 'draft-2') }),
      stages: () => [
        manager(by, 'department_approval', 1.3),
        {
          step: 'legal_review',
          who: except(TEAMS['legal-affairs'], by),
          outcome: 'approve',
          wait: 4.8,
          returns: true,
          conditions: true,
          takeover: 480,
          fill: () => () => ({
            legal_risk: risk,
            legal_summary: `${issue} The reviewed draft replaces the clause with the University standard.`,
            reviewed_draft: fileOf(title, 'reviewed'),
          }),
        },
        ...(data
          ? [
              {
                step: 'security_review',
                who: TEAMS['information-security'],
                outcome: 'approve',
                wait: 3.2,
                takeover: 480,
                fill: () => () => ({
                  data_terms: true,
                  security_findings: `The data protection schedule covers the exchange with ${counterparty}.`,
                }),
              } as const satisfies Stage,
            ]
          : []),
        ...(value > COMMITTEE_LIMIT
          ? [
              {
                step: 'review_committee',
                who: GROUPS.contracts.members,
                votes: 4,
                outcome: 'approve',
                wait: 2.4,
              } as const satisfies Stage,
            ]
          : []),
        value > SIGNATORY_LIMIT
          ? {
              step: 'executive_signature',
              who: ['catherine'],
              outcome: 'approve',
              wait: 2.1,
              fill: () => () => ({ executive_signature_signature: markOf('catherine') }),
            }
          : {
              step: 'director_signature',
              who: ['robert'],
              outcome: 'approve',
              wait: 1.7,
              fill: () => () => ({ director_signature_signature: markOf('robert') }),
            },
      ],
    })
  }

  for (const [by, title, group, type, fte, low, high, grade, reason] of POSITIONS) {
    all.push({
      flow: 'position',
      by,
      subject: title,
      party: homeOf(by),
      amount: high,
      values: (x, day) => ({
        position_title: title,
        department: homeOf(by),
        employee_group: group,
        request_type: type,
        ...(type === 'New position'
          ? {}
          : { incumbent: `Position ${4100 + title.length * 13}, vacant since the last quarter` }),
        fte,
        start_date: x.date(65 - day),
        ...(group === 'Research staff' ? { end_date: x.date(65 - day + 500) } : {}),
        salary_minimum: low,
        salary_maximum: high,
        fund_type: group === 'Research staff' ? 'Sponsored project' : 'Department operating budget',
        cost_center: costCenterOf(by),
        justification: reason,
        hiring_manager: x.id(managerOf(by) ?? by),
        position_description: fileOf(title, 'description'),
      }),
      corrected: () => ({ position_description: fileOf(title, 'description-revised') }),
      stages: () => [
        manager(by, 'manager_approval', 1.5),
        ...dean(by, false),
        {
          step: 'classification',
          who: except(TEAMS['human-resources'], by),
          outcome: 'approve',
          wait: 3.6,
          reject: true,
          returns: true,
          takeover: 480,
          fill: () => () => ({
            pay_grade: grade,
            hr_note: `The duties of the ${title} correspond to grade ${grade}.`,
          }),
        },
        {
          step: 'position_control',
          who: GROUPS.positions.members,
          votes: 3,
          outcome: 'approve',
          wait: 2.8,
        },
      ],
    })
  }

  for (const [by, investigator, title, sponsor, type, direct, years, activities] of PROPOSALS) {
    const education = /Education|Humanities|Foundation/.test(sponsor)
    const rate = education ? 15 : 54.5
    const total = Math.round(direct * (1 + rate / 100))
    const reference = `${sponsor
      .split(' ')
      .map((word) => word[0])
      .join('')}-${chance.between(260_000, 279_999)}`
    all.push({
      flow: 'proposal',
      by,
      subject: title,
      party: sponsor,
      amount: total,
      values: (x, day) => ({
        proposal_title: title,
        department: homeOf(by),
        investigator: x.id(investigator),
        ...(direct > 300_000
          ? {
              co_investigators: [
                { name: 'Marcus Delacroix', department: 'Chemistry', effort: '5 percent' },
              ],
            }
          : {}),
        sponsor,
        proposal_type: type,
        sponsor_deadline: x.date(18 - day),
        period_start: x.date(120 - day),
        period_end: x.date(120 - day + years * 250),
        direct_costs: direct,
        indirect_rate: rate,
        total,
        cost_share: direct > 600_000 ? 'yes' : 'no',
        ...(direct > 600_000 ? { cost_share_amount: Math.round(direct * 0.1) } : {}),
        needs_compliance: activities.length > 0 ? 'yes' : 'no',
        ...(activities.length > 0 ? { regulated_activities: activities } : {}),
        narrative: fileOf(title, 'narrative'),
        budget_file: fileOf(title, 'budget'),
      }),
      corrected: () => ({ budget_file: fileOf(title, 'budget-revised') }),
      stages: () => [
        manager(by, 'department_approval', 0.8),
        ...dean(by, true),
        ...(activities.length > 0
          ? [
              {
                step: 'compliance_review',
                who: TEAMS['research-compliance'],
                outcome: 'approve',
                wait: 1.9,
                returns: true,
                fill: () => () => ({
                  protocols_verified: true,
                  protocol_numbers: `RC-${1200 + title.length * 3}`,
                }),
              } as const satisfies Stage,
            ]
          : []),
        {
          step: 'sponsored_programs_review',
          who: except(TEAMS['research-administration'], by),
          outcome: 'approve',
          wait: 1.6,
          reject: true,
          returns: true,
          takeover: 240,
          fill: () => () => ({
            budget_checked: true,
            guidelines_checked: true,
            review_note: `Indirect costs of ${dollars(total - direct)} follow the rate of ${sponsor}.`,
          }),
        },
        {
          step: 'sponsor_submission',
          who: except(['samuel', 'emily'], by),
          outcome: 'submit',
          wait: 0.9,
          fill: () => (x, day) => ({ sponsor_reference: reference, submitted_on: x.date(-day) }),
        },
      ],
    })
  }

  for (const [by, subject, organization, relationship, value, business, overlap] of DISCLOSURES) {
    const plan = `The person takes no part in University decisions that concern ${organization}. Purchases from it go to a second reviewer.`
    const referred = business === 'yes' && (value > 5000 || relationship === 'Equity ownership')
    all.push({
      flow: 'disclosure',
      by,
      subject,
      party: organization,
      amount: value,
      values: () => ({
        subject,
        department: homeOf(by),
        disclosure_type: 'New interest',
        has_interest: 'yes',
        interests: [{ organization, relationship, yearly_value: value }],
        relationship: [relationship],
        does_business: business,
        overlap,
      }),
      signed: () => ({ discloser_signature: markOf(by) }),
      corrected: () => ({
        overlap: `${overlap} The work is limited to four days a quarter.`,
        discloser_signature: markOf(by),
      }),
      stages: () => [
        manager(by, 'manager_review', 1.8, {
          outcome: 'forward',
          reject: undefined,
          fill: () => () => ({
            manager_statement: `I know of the activity with ${organization}. It has not affected the duties of the department.`,
          }),
        }),
        {
          step: 'compliance_review',
          who: except(TEAMS['research-compliance'], by),
          outcome: referred ? 'refer_to_committee' : 'no_conflict',
          wait: 3.4,
          returns: true,
          takeover: 480,
          fill: () => (): Data =>
            referred
              ? { conflict_level: 'Potential conflict', proposed_plan: plan }
              : { conflict_level: 'No conflict' },
        },
        ...(referred
          ? ([
              {
                step: 'committee_decision',
                who: GROUPS.conflicts.members.filter((each) => each !== managerOf(by)),
                votes: 3,
                outcome: 'approve',
                wait: 2.6,
              },
              {
                step: 'plan_acceptance',
                who: [by],
                outcome: 'accept',
                wait: 1.2,
                fill: (who) => () => ({ plan_signature: markOf(who) }),
              },
            ] as const satisfies readonly Stage[])
          : []),
      ],
    })
  }

  for (const by of ANNUAL) {
    all.push({
      flow: 'disclosure',
      by,
      subject: `Annual statement, ${nameOf(by)}`,
      party: homeOf(by),
      amount: 0,
      values: () => ({
        subject: `Annual statement, ${nameOf(by)}`,
        department: homeOf(by),
        disclosure_type: 'Annual',
        has_interest: 'no',
      }),
      signed: () => ({ discloser_signature: markOf(by) }),
      stages: () => [
        {
          step: 'compliance_review',
          who: TEAMS['research-compliance'],
          outcome: 'no_conflict',
          wait: 2.2,
          fill: () => () => ({ conflict_level: 'No conflict' }),
        },
      ],
    })
  }

  for (const [by, summary, area, section, reason, risk, controls, long] of EXCEPTIONS) {
    const [step, who] =
      area === 'Information security'
        ? (['security_policy_review', TEAMS['information-security']] as const)
        : area === 'Procurement'
          ? (['procurement_policy_review', ['angela']] as const)
          : (['employment_policy_review', TEAMS['human-resources']] as const)
    all.push({
      flow: 'exception',
      by,
      subject: summary,
      party: section,
      amount: 0,
      values: (x, day) => ({
        summary,
        department: homeOf(by),
        policy_area: area,
        policy_section: section,
        reason,
        risk,
        controls,
        term: long ? 'Up to one year' : 'Up to 90 days',
        ends_on: x.date((long ? 240 : 60) - day),
        evidence: fileOf(summary, 'evidence'),
      }),
      corrected: () => ({ controls: `${controls} The owner reviews the controls each month.` }),
      stages: () => [
        manager(by, 'manager_approval', 1.2),
        {
          step,
          who: except(who, by),
          outcome: 'approve',
          wait: 2.9,
          reject: true,
          returns: true,
          conditions: true,
          fill: () => () => ({
            risk_rating: long ? 'Moderate' : 'Low',
            recommendation: `The exception to the ${section.split(',')[0].toLowerCase()} is acceptable with the stated controls.`,
          }),
        },
        ...(long
          ? [
              {
                step: 'executive_approval',
                who: ['catherine'],
                outcome: 'approve',
                wait: 1.9,
                fill: () => () => ({ executive_signature: markOf('catherine') }),
              } as const satisfies Stage,
            ]
          : []),
      ],
    })
  }
  return all
}

function place(by: PersonKey): string {
  const home = homeOf(by)
  if (has(ENGINEERING, home)) return 'Whitlock Engineering Center, room 104'
  if (home === 'Chemistry') return 'Garrison Hall of Chemistry, stockroom'
  if (home === 'History') return 'Aldrich Hall, room 202'
  if (home === 'Registrar') return 'Student Services Building, room 104'
  return 'Administration Building, mail services'
}

/** When a task is due: it passed, it is today, it is tomorrow, or it has time. */
type Due = 'late' | 'today' | 'tomorrow' | 'later'

/** The work that waits now: how many requests of a form wait at a step, who has taken them and when they are due. */
type Waiting = {
  readonly flow: FlowKey
  readonly step: string
  readonly count: number
  /** Only requests of these people, so the task goes to their manager or back to them. */
  readonly from?: readonly PersonKey[]
  /** The people who have taken one, for the first ones of the count; `first` is the first who can. */
  readonly held?: readonly (PersonKey | 'first')[]
  /** When the first ones of the count are due. The others have time. */
  readonly due?: readonly Due[]
  /** The step returned the request, and it waits at this earlier one: `request` for the person who asked. */
  readonly returnedTo?: string
  /** How many offices have decided, on a step that asks several at the same time; one more still waits. */
  readonly decided?: number
}

const CIVIL: readonly PersonKey[] = ['monica', 'wei', 'sarah', 'hannah']
const ELSEWHERE: readonly PersonKey[] = PEOPLE.map(({ key }) => key).filter(
  (key) => !CIVIL.includes(key)
)

const WAITING: readonly Waiting[] = [
  // What came back to an earlier approval, which every list shows.
  { flow: 'purchase', step: 'finance_approval', count: 1, returnedTo: 'procurement_review' },
  { flow: 'contract', step: 'director_signature', count: 1, returnedTo: 'legal_review' },
  { flow: 'vendor', step: 'vendor_record', count: 1, returnedTo: 'vendor_screening' },
  { flow: 'access', step: 'provisioning', count: 1, returnedTo: 'security_review' },
  { flow: 'travel', step: 'cost_review', count: 1, returnedTo: 'manager_approval' },
  { flow: 'position', step: 'classification', count: 1, returnedTo: 'manager_approval' },
  {
    flow: 'proposal',
    step: 'sponsored_programs_review',
    count: 1,
    returnedTo: 'department_approval',
  },
  { flow: 'facilities', step: 'work', count: 1, returnedTo: 'assignment' },
  // What came back to the person who asked.
  {
    flow: 'purchase',
    step: 'procurement_review',
    count: 1,
    from: ['monica'],
    returnedTo: 'request',
  },
  {
    flow: 'purchase',
    step: 'department_approval',
    count: 1,
    from: ['christopher'],
    returnedTo: 'request',
  },
  {
    flow: 'facilities',
    step: 'assignment',
    count: 1,
    from: ['christopher'],
    returnedTo: 'request',
  },
  { flow: 'travel', step: 'manager_approval', count: 1, from: ['wei'], returnedTo: 'request' },
  {
    flow: 'travel',
    step: 'cost_review',
    count: 1,
    from: ['gregory', 'amara'],
    returnedTo: 'request',
  },
  {
    flow: 'access',
    step: 'security_review',
    count: 1,
    from: ['teresa', 'steven'],
    returnedTo: 'request',
  },
  {
    flow: 'vendor',
    step: 'vendor_screening',
    count: 1,
    from: ['paul', 'gary'],
    returnedTo: 'request',
  },
  {
    flow: 'contract',
    step: 'legal_review',
    count: 1,
    from: ['paul', 'teresa'],
    returnedTo: 'request',
  },
  {
    flow: 'purchase',
    step: 'department_approval',
    count: 3,
    from: CIVIL,
    held: ['first'],
  },
  {
    flow: 'purchase',
    step: 'department_approval',
    count: 2,
    from: ['christopher', 'teresa'],
    held: ['first'],
  },
  {
    flow: 'purchase',
    step: 'procurement_review',
    count: 8,
    held: ['james', 'nadia', 'peter', 'james', 'nadia', 'peter'],
    // Most of what is late waits here, so the reports have an answer.
    due: ['late', 'late', 'late', 'late', 'late', 'tomorrow', 'today'],
  },
  {
    flow: 'purchase',
    step: 'finance_approval',
    count: 2,
    held: ['first'],
    due: ['later', 'today'],
  },
  { flow: 'purchase', step: 'specialist_review', count: 1, decided: 2 },
  { flow: 'purchase', step: 'specialist_review', count: 1, decided: 1, due: ['tomorrow'] },
  { flow: 'purchase', step: 'specialist_review', count: 1, decided: 0 },
  { flow: 'purchase', step: 'executive_approval', count: 1, held: ['first'] },
  {
    flow: 'purchase',
    step: 'purchase_order',
    count: 4,
    held: ['james', 'peter', 'nadia'],
    due: ['today', 'later', 'tomorrow'],
  },
  { flow: 'travel', step: 'manager_approval', count: 2, from: CIVIL },
  {
    flow: 'travel',
    step: 'manager_approval',
    count: 3,
    from: ELSEWHERE,
    held: ['first'],
    due: ['late', 'tomorrow'],
  },
  { flow: 'travel', step: 'export_control_review', count: 1, held: ['julia'] },
  {
    flow: 'travel',
    step: 'cost_review',
    count: 3,
    held: ['susan', 'grace', 'susan'],
    due: ['tomorrow'],
  },
  { flow: 'vendor', step: 'vendor_screening', count: 2, held: ['grace', 'susan'] },
  { flow: 'vendor', step: 'security_review', count: 2, held: ['priya'], due: ['today'] },
  { flow: 'vendor', step: 'procurement_approval', count: 1, held: ['first'] },
  { flow: 'vendor', step: 'vendor_record', count: 2, held: ['susan'], due: ['tomorrow'] },
  { flow: 'position', step: 'manager_approval', count: 1, from: CIVIL, held: ['first'] },
  {
    flow: 'position',
    step: 'classification',
    count: 2,
    held: ['rebecca', 'kevin'],
    due: ['today'],
  },
  { flow: 'position', step: 'position_control', count: 1, due: ['tomorrow'] },
  { flow: 'access', step: 'manager_approval', count: 1, from: CIVIL },
  { flow: 'access', step: 'manager_approval', count: 1, held: ['first'], due: ['tomorrow'] },
  {
    flow: 'access',
    step: 'data_owner_approval',
    count: 3,
    held: ['first', 'first'],
    due: ['later', 'today'],
  },
  {
    flow: 'access',
    step: 'security_review',
    count: 4,
    held: ['priya', 'michael', 'michael'],
    due: ['tomorrow', 'late', 'late'],
  },
  {
    flow: 'access',
    step: 'provisioning',
    count: 5,
    held: ['eric', 'owen', 'eric', 'owen'],
    due: ['today'],
  },
  { flow: 'proposal', step: 'dean_of_engineering', count: 1, held: ['first'] },
  { flow: 'proposal', step: 'compliance_review', count: 1, held: ['julia'] },
  { flow: 'proposal', step: 'sponsored_programs_review', count: 2, held: ['samuel', 'emily'] },
  { flow: 'disclosure', step: 'manager_review', count: 1, held: ['first'] },
  { flow: 'disclosure', step: 'compliance_review', count: 2, held: ['julia'], due: ['tomorrow'] },
  { flow: 'disclosure', step: 'committee_decision', count: 1 },
  { flow: 'contract', step: 'legal_review', count: 2, held: ['joel', 'caroline'] },
  { flow: 'contract', step: 'security_review', count: 1, due: ['today'] },
  { flow: 'contract', step: 'review_committee', count: 1 },
  { flow: 'contract', step: 'director_signature', count: 1, due: ['today'] },
  {
    flow: 'facilities',
    step: 'assignment',
    count: 3,
    held: ['denise'],
    due: ['tomorrow', 'today'],
  },
  { flow: 'facilities', step: 'cost_approval', count: 1, from: CIVIL },
  {
    flow: 'facilities',
    step: 'work',
    count: 6,
    held: ['gary', 'gary', 'denise', 'carlos', 'denise'],
    due: ['today', 'later', 'tomorrow'],
  },
  { flow: 'facilities', step: 'confirmation', count: 2, from: ['monica'] },
  { flow: 'facilities', step: 'confirmation', count: 1, from: ['teresa'] },
  { flow: 'exception', step: 'security_policy_review', count: 1, held: ['priya'] },
  { flow: 'exception', step: 'executive_approval', count: 1, held: ['first'], due: ['tomorrow'] },
]

/** The deadline of every step in minutes, as its form sets it. */
const DEADLINES: ReadonlyMap<string, number> = new Map(
  (Object.keys(FLOWS) as FlowKey[]).flatMap((flow) => {
    const { steps } = FLOWS[flow].definition({ user: String, team: String, group: String })
    return steps.map((step) => [`${flow} ${step.key}`, step.deadlineMinutes ?? 0] as const)
  })
)

/** How busy each month is for a form, January first: a fiscal year ends in June, a term starts in August. */
const SEASON: Partial<Record<FlowKey, readonly number[]>> = {
  purchase: [1, 1, 1.1, 1.3, 1.8, 2.2, 0.7, 1.2, 1.3, 1.1, 1, 0.6],
  travel: [1, 1.3, 1.4, 1.2, 1.1, 0.8, 0.6, 0.9, 1.6, 1.5, 0.9, 0.4],
  position: [1.4, 1.6, 1.5, 1.1, 0.9, 0.7, 0.6, 0.8, 1.2, 1.3, 1, 0.5],
  access: [1.3, 0.9, 0.8, 0.8, 0.9, 0.9, 1, 2, 1.8, 1, 0.9, 0.5],
  proposal: [1.6, 1.4, 0.9, 0.8, 0.8, 0.9, 0.7, 0.8, 1.2, 1.7, 1.3, 0.6],
  facilities: [1.4, 1.2, 1, 0.9, 1.1, 1.2, 1.5, 1.7, 1.1, 1, 1.1, 0.8],
  disclosure: [2, 1.6, 0.8, 0.6, 0.6, 0.6, 0.6, 0.8, 1.6, 1.4, 0.8, 0.6],
}

type Timed = { readonly at: number; readonly make: (moment: Moment) => Act }

/** What people did with the catalog, up to now. */
export function generated(now: number): readonly Story[] {
  const chance = chanceOf(20_260_917)
  const pool = [...drafts(chance)]
  const say = speaker(chance)
  const stories: Story[] = []
  const today = minutesToday(now)
  // Over a weekend some of the written requests pass their deadline too, so fewer of these do.
  let late = [1, 2].includes(new Date(now).getDay()) ? 4 : 10
  // Those that ask for certain people choose first.
  const order = [...WAITING.filter((each) => each.from), ...WAITING.filter((each) => !each.from)]
  for (const waiting of order) {
    for (let turn = 0; turn < waiting.count; turn += 1) {
      const fits = pool.filter(
        (draft) =>
          draft.flow === waiting.flow &&
          // Monica has enough of her own (written.ts), so the others wait in the lists too.
          (waiting.from === undefined ? draft.by !== 'monica' : waiting.from.includes(draft.by)) &&
          draft.stages({ travel: TRAVEL_LIMIT }).some(
            ({ step, parts = [] }) =>
              step === waiting.step &&
              // Several offices side by side, so at least two apply and one still waits.
              (waiting.decided === undefined || parts.length > Math.max(waiting.decided, 1))
          )
      )
      if (fits.length === 0) {
        throw new Error(`demo history: nothing can wait at ${waiting.step}`)
      }
      const found = pool.indexOf(chance.pick(fits))
      const [draft] = pool.splice(found, 1)
      let due = waiting.due?.[turn] ?? 'later'
      if (due === 'late') {
        late -= 1
        if (late < 0) due = 'later'
      }
      const since =
        waiting.returnedTo !== undefined
          ? today - chance.between(90, 2 * DAY)
          : sinceFor(waiting, due, now, today, chance)
      stories.push(waits(draft, waiting, since, today, waiting.held?.[turn], chance, say))
    }
  }
  if (today < 60) stories.push(...early(pool, now, chance))
  for (const draft of pool) {
    const day = startDay(now, draft.flow, chance)
    stories.push(happens(draft, day, today, chance, say))
  }
  return stories
}

/** The minutes of work that today has had. A weekend and an early morning have none. */
function minutesToday(now: number): number {
  const time = new Date(now)
  if (time.getDay() === 0 || time.getDay() === 6) return 0
  return Math.min(DAY - 1, Math.max(0, time.getHours() * 60 + time.getMinutes() - OPENS - 2))
}

/**
 * When a task began, in minutes of work, so that it is due as the plan says. A
 * deadline runs on every day and people begin on workdays, so some days have
 * no such time; the task then has time.
 */
function sinceFor(waiting: Waiting, due: Due, now: number, today: number, chance: Chance): number {
  const deadline = (DEADLINES.get(`${waiting.flow} ${waiting.step}`) ?? 0) * 60_000
  const dayOf = (time: number): string => new Date(time).toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const found: number[] = []
  const roomy: number[] = []
  for (let since = today - 25; since > -18 * DAY; since -= 17) {
    const at = timeOf(now, momentOf(since)) + deadline
    const age = today - since
    if (age < 2 * DAY + 200 && (deadline === 0 || at > now + 2 * 86_400_000)) roomy.push(since)
    if (due === 'late' && at < now - 3_600_000 && at > now - 6 * 86_400_000) found.push(since)
    if (due === 'today' && at > now + 1_200_000 && dayOf(at) === dayOf(now)) found.push(since)
    if (due === 'tomorrow' && dayOf(at) === tomorrow.toDateString()) found.push(since)
  }
  if (found.length > 0) return chance.pick(found)
  return roomy.length > 0 ? chance.pick(roomy) : today - 25
}

/** Before the offices open, and on a weekend, a few people have asked for something already. */
function early(pool: Draft[], now: number, chance: Chance): readonly Story[] {
  const time = new Date(now)
  const minutes = time.getHours() * 60 + time.getMinutes()
  if (minutes < 30) return []
  const clock = (minute: number): Moment => [
    0,
    `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
  ]
  return (['travel', 'purchase'] as const).flatMap((flow) => {
    const found = pool.findIndex((draft) => draft.flow === flow)
    const [draft] = found === -1 ? [] : pool.splice(found, 1)
    if (draft === undefined) return []
    const start = minutes - chance.between(12, Math.min(minutes - 2, 150))
    const at = clock(start)
    return {
      name: draft.subject,
      flow,
      by: draft.by,
      at,
      values: (facts: Facts) => draft.values(facts, 0),
      acts: [{ do: 'submit', at: clock(start + 7) }],
    } satisfies Story
  })
}

/** A day of the last six months, by how busy each month is for the form. */
function startDay(now: number, flow: FlowKey, chance: Chance): number {
  const season = SEASON[flow]
  for (;;) {
    const day = chance.between(2, OLDEST)
    if (season === undefined) return day
    const month = new Date(now - (day * 7 * 86_400_000) / 5).getMonth()
    if (chance.next() * 2.2 < (season[month] ?? 1)) return day
  }
}

/** A wait around the usual one; now and then somebody is away and it takes a week more. */
function waitOf(stage: Stage, chance: Chance): number {
  const spread = 0.25 + chance.next() * 1.1 + chance.next() * 0.9
  const away = chance.next() < 0.05 ? chance.between(4, 8) : 0
  return Math.round((stage.wait * spread + away) * DAY) + 7
}

/** Who takes a task: the first of a team takes half of it. */
function taker(who: readonly PersonKey[], chance: Chance): PersonKey {
  for (const person of who) if (chance.next() < 0.5) return person
  return who[0] as PersonKey
}

/** One step done as it should be: taken, or voted on, and finished. */
function done(stage: Stage, from: number, draft: Draft, chance: Chance, say: Say): Passed {
  if (stage.parts !== undefined) return together(stage, stage.parts, from, draft, chance, say)
  if (stage.votes !== undefined) {
    const acts: Timed[] = []
    let at = from
    for (const by of stage.who.slice(0, stage.votes)) {
      at += Math.round(waitOf(stage, chance) / 2)
      const comment = chance.next() < 0.5 ? say('vote', draft, stage.step) : undefined
      acts.push({
        at,
        make: (moment) => ({
          do: 'decide',
          by,
          at: moment,
          outcome: 'approve',
          ...written(comment),
        }),
      })
    }
    return { acts, at }
  }
  const by = taker(stage.who, chance)
  const at = from + waitOf(stage, chance)
  const end = at + chance.between(4, 55)
  return {
    acts: [take(by, at), finish(stage, by, end, stage.outcome, draft, chance, say)],
    at: end,
  }
}

/** The parts of a step decide side by side, each when its people come to it (WF-6). */
function together(
  stage: Stage,
  parts: readonly Part[],
  from: number,
  draft: Draft,
  chance: Chance,
  say: Say
): Passed {
  const acts = parts.map((part) => {
    const at = from + waitOf(stage, chance)
    const comment =
      chance.next() < 0.6 ? say('vote', draft, `${stage.step} ${part.key}`) : undefined
    return partAct(part, taker(part.who, chance), at, stage.outcome, comment)
  })
  return { acts, at: Math.max(...acts.map((act) => act.at)) }
}

/** One person decides for one part. */
const partAct = (
  part: Part,
  by: PersonKey,
  at: number,
  outcome: string,
  comment: string | undefined
): Timed => ({
  at,
  make: (moment) => ({
    do: 'decide',
    by,
    at: moment,
    outcome,
    part: part.key,
    ...written(comment),
  }),
})

type Passed = { readonly acts: readonly Timed[]; readonly at: number }

const take = (by: PersonKey, at: number): Timed => ({
  at,
  make: (moment) => ({ do: 'claim', by, at: moment }),
})

function finish(
  stage: Stage,
  by: PersonKey,
  at: number,
  outcome: string,
  draft: Draft,
  chance: Chance,
  say: Say
): Timed {
  const kind: PhraseKind | undefined =
    outcome === 'reject'
      ? 'reject'
      : outcome === 'approve_with_conditions'
        ? 'condition'
        : outcome === 'approve' && chance.next() < 0.4
          ? 'approve'
          : undefined
  const comment = kind === undefined ? undefined : say(kind, draft, stage.step)
  return {
    at,
    make: (moment) => ({
      do: 'complete',
      by,
      at: moment,
      outcome,
      ...written(comment),
      ...(stage.fill === undefined
        ? {}
        : { values: (facts: Facts) => stage.fill?.(by)(facts, moment[0]) ?? {} }),
    }),
  }
}

/** The requests that have a question already: one is enough. */
const talked = new WeakSet<Draft>()

/** A question about the form and its answer, in the middle of a wait. */
function talk(draft: Draft, by: PersonKey, at: number, chance: Chance): readonly Timed[] {
  if (by === draft.by || draft.flow === 'disclosure' || talked.has(draft)) return []
  talked.add(draft)
  const own = [...(TALKS[draft.flow] ?? []), ...(draft.goods ? (TALKS.goods ?? []) : [])]
  const [question, answer] = chance
    .pick(own.length > 4 && chance.next() < 0.8 ? own : [...own, ...(TALKS.any ?? [])])
    .map(filled(draft))
  if (question === undefined || answer === undefined) return []
  return [
    { at, make: (moment) => ({ do: 'comment', by, at: moment, text: question }) },
    {
      at: at + 37,
      make: (moment) => ({
        do: 'comment',
        by: draft.by,
        at: moment,
        text: answer,
        reply: true,
      }),
    },
  ]
}

/** A request that waits at one step now, since a minute of work. */
function waits(
  draft: Draft,
  waiting: Waiting,
  since: number,
  today: number,
  held: PersonKey | 'first' | undefined,
  chance: Chance,
  say: Say
): Story {
  const acts: Timed[] = [submitAt(draft, chance.between(6, 34))]
  const age = today - since
  let at = 40
  const stages = draft.stages({ travel: TRAVEL_LIMIT })
  for (const stage of stages) {
    if (stage.step === waiting.step) {
      const [first] = stage.who
      const holder = held === 'first' ? first : held
      if (stage.parts !== undefined) {
        const passed = together(
          { ...stage, wait: 0.2 },
          stage.parts.slice(0, waiting.decided),
          at,
          draft,
          chance,
          say
        )
        acts.push(...passed.acts)
      } else if (waiting.returnedTo !== undefined && first !== undefined) {
        const to = waiting.returnedTo
        const comment = say(to === 'request' ? 'return' : 'recheck', draft, to)
        const took = at + chance.between(50, DAY / 2)
        acts.push(take(first, took), {
          at: took + 18,
          make: (moment) => ({ do: 'send back', by: first, at: moment, to, comment }),
        })
        at = took + 18
      } else if (stage.votes !== undefined) {
        // One of the committee has decided, and the others wait to.
        const comment = say('vote', draft, stage.step)
        const by = stage.who[1] as PersonKey
        acts.push({
          at: at + Math.round(age * 0.6),
          make: (moment) => ({ do: 'decide', by, at: moment, outcome: 'approve', comment }),
        })
      } else if (holder !== undefined) {
        acts.push(take(holder, at + Math.round(age * 0.5)))
        if (chance.next() < 0.6)
          acts.push(...talk(draft, holder, at + Math.round(age * 0.6), chance))
      } else if (first !== undefined && age > 4 * DAY && chance.next() < 0.6) {
        acts.push(...talk(draft, first, at + Math.round(age * 0.7), chance))
      }
      break
    }
    // What came back went through its first steps quickly, so it stands with the new ones.
    const wait = stage.wait * (waiting.returnedTo === undefined ? 0.6 : 0.15)
    const passed = done({ ...stage, wait }, at, draft, chance, say)
    acts.push(...passed.acts)
    at = passed.at
  }
  return told(draft, since - at, today, acts)
}

const submitAt = (draft: Draft, at: number): Timed => ({
  at,
  make: (moment) => ({
    do: 'submit',
    at: moment,
    ...(draft.signed === undefined
      ? {}
      : { values: (facts: Facts) => draft.signed?.(facts, moment[0]) ?? {} }),
  }),
})

/** A request that went its way from one day on, with what can happen on the way. */
function happens(draft: Draft, day: number, today: number, chance: Chance, say: Say): Story {
  const start = -day * DAY + chance.between(0, DAY - 60)
  const limit = day > SECOND_VERSION[0] ? FIRST_TRAVEL_LIMIT : TRAVEL_LIMIT
  const stages = draft.stages({ travel: limit })
  const acts: Timed[] = [submitAt(draft, chance.between(6, 34))]
  let at = 40
  const ends = chance.next()
  if (ends < 0.05 && stages.length > 1) {
    const reason = say('withdraw', draft, 'request')
    acts.push({
      at: at + chance.between(30, 170),
      make: (moment) => ({ do: 'withdraw', at: moment, reason }),
    })
    return over(draft, start, today, acts, chance)
  }
  if (ends > 0.98 && stages.length > 1) {
    const reason = say('cancel', draft, 'request')
    const by = FLOWS[draft.flow].owner
    acts.push({
      at: at + chance.between(120, 700),
      make: (moment) => ({ do: 'cancel', by, at: moment, reason }),
    })
    return over(draft, start, today, acts, chance)
  }
  let returned = draft.corrected !== undefined && chance.next() < 0.17
  const refused = chance.next() < 0.13
  for (let index = 0; index < stages.length; index += 1) {
    const stage = stages[index] as Stage
    const last = !stages.slice(index + 1).some((each) => each.reject)
    const turn = chance.next()
    if (
      returned &&
      stage.returns &&
      (turn < 0.5 || !stages.slice(index + 1).some((s) => s.returns))
    ) {
      returned = false
      const by = taker(stage.who, chance)
      const took = at + waitOf(stage, chance)
      const comment = say('return', draft, stage.step)
      const again = took + 20 + chance.between(60, 2 * DAY)
      // Nobody takes a task that several offices share.
      if (stage.parts === undefined) acts.push(take(by, took))
      acts.push({
        at: took + 18,
        make: (moment) => ({ do: 'send back', by, at: moment, to: 'request', comment }),
      })
      acts.push({
        at: again,
        make: (moment) => ({
          do: 'submit',
          at: moment,
          values: (facts) => draft.corrected?.(facts, moment[0]) ?? {},
        }),
      })
      at = again + 5
      index = -1
      continue
    }
    if (refused && stage.reject && (turn < 0.45 || last)) {
      const by = taker(stage.who, chance)
      const took = at + waitOf(stage, chance)
      const part = stage.parts?.find(({ who }) => who.includes(by))
      if (part === undefined) {
        acts.push(take(by, took), finish(stage, by, took + 25, 'reject', draft, chance, say))
      } else {
        const comment = say('reject', draft, `${stage.step} ${part.key}`)
        acts.push(partAct(part, by, took + 25, 'reject', comment))
      }
      break
    }
    if (stage.takeover !== undefined && stage.who.length > 1 && turn > 0.9) {
      const [first, second] = stage.who as readonly [PersonKey, PersonKey]
      const took = at + waitOf(stage, chance)
      const over = took + stage.takeover + chance.between(60, 700)
      const reason = say('takeover', draft, stage.step, first)
      acts.push(take(first, took), {
        at: over,
        make: (moment) => ({ do: 'take over', by: second, at: moment, reason }),
      })
      acts.push(finish(stage, second, over + 21, stage.outcome, draft, chance, say))
      at = over + 21
      continue
    }
    const alone = stage.votes === undefined && stage.parts === undefined
    if (stage.who.length > 1 && alone && turn > 0.83 && turn <= 0.9) {
      const [first, second] = stage.who as readonly [PersonKey, PersonKey]
      const took = at + waitOf(stage, chance)
      const reason = say('release', draft, stage.step)
      acts.push(take(first, took), {
        at: took + 95,
        make: (moment) => ({ do: 'release', by: first, at: moment, reason }),
      })
      acts.push(take(second, took + 260))
      acts.push(finish(stage, second, took + 285, stage.outcome, draft, chance, say))
      at = took + 285
      continue
    }
    if (stage.who.length > 1 && alone && turn > 0.4 && turn < 0.46) {
      const [first, second] = stage.who as readonly [PersonKey, PersonKey]
      const given = at + waitOf(stage, chance)
      const reason = say('reassign', draft, stage.step, first)
      const by = FLOWS[draft.flow].owner
      acts.push({
        at: given,
        make: (moment) => ({ do: 'reassign', by, to: second, at: moment, reason }),
      })
      acts.push(finish(stage, second, given + 190, stage.outcome, draft, chance, say))
      at = given + 190
      continue
    }
    if (stage.conditions && turn > 0.6 && turn < 0.78) {
      const by = taker(stage.who, chance)
      const took = at + waitOf(stage, chance)
      acts.push(
        take(by, took),
        finish(stage, by, took + 31, 'approve_with_conditions', draft, chance, say)
      )
      at = took + 31
      continue
    }
    const passed = done(stage, at, draft, chance, say)
    const [first] = stage.who
    if (first !== undefined && alone && turn > 0.78 && passed.at - at > 260) {
      acts.push(...talk(draft, first, at + 55, chance))
    }
    acts.push(...passed.acts)
    at = passed.at
  }
  return over(draft, start, today, acts, chance)
}

/** A request that came to its end, some time before now. */
function over(
  draft: Draft,
  start: number,
  today: number,
  acts: readonly Timed[],
  chance: Chance
): Story {
  const end = start + Math.max(...acts.map((act) => act.at))
  // What is still open is made on purpose (WAITING), so this one ends a little earlier.
  const late = end >= today - 15 ? end - today + chance.between(20, 6 * DAY) : 0
  return told(draft, start - late, today, acts)
}

/** The story of a request, with every act that comes before now. */
function told(draft: Draft, start: number, today: number, acts: readonly Timed[]): Story {
  const at = momentOf(start)
  return {
    name: draft.subject,
    flow: draft.flow,
    by: draft.by,
    at,
    values: (facts) => draft.values(facts, at[0]),
    acts: acts
      .filter((act) => start + act.at < today)
      .sort((a, b) => a.at - b.at)
      .map((act) => act.make(momentOf(start + act.at))),
  }
}

/** Minutes of work from the start of today, as a day and a time. */
function momentOf(minutes: number): Moment {
  const day = -Math.floor(minutes / DAY)
  const time = OPENS + (((minutes % DAY) + DAY) % DAY)
  const two = (value: number): string => String(value).padStart(2, '0')
  return [day, `${two(Math.floor(time / 60))}:${two(time % 60)}`]
}

/** Write the facts of a request into a sentence. */
const filled =
  (draft: Draft, person?: PersonKey) =>
  (sentence: string): string =>
    sentence
      .replaceAll('{party}', draft.party)
      .replaceAll('{amount}', dollars(draft.amount))
      .replaceAll('{person}', person === undefined ? '' : nameOf(person))

const written = (comment: string | undefined): { readonly comment?: string } =>
  comment === undefined ? {} : { comment }

type Say = (kind: PhraseKind, draft: Draft, step: string, person?: PersonKey) => string

/** So short that many people write it: "Approved." */
const SHORT = 22

/**
 * What a person writes: words for the step before words for the form, and before
 * words for everything. Whole sentences come round again only when all were said,
 * and nobody on a request repeats what another one wrote there.
 */
function speaker(chance: Chance): Say {
  const times = new Map<string, number>()
  const here = new WeakMap<Draft, Set<string>>()
  return (kind, draft, step, person) => {
    const phrases = PHRASES[kind]
    const own = [
      ...(phrases[`${draft.flow} ${step}`] ?? []),
      ...(draft.goods ? (phrases[`goods ${step}`] ?? []) : []),
      ...(phrases[draft.flow] ?? []),
    ]
    const all = phrases.any ?? []
    const general = own.length === 0 || (FREE.has(kind) && chance.next() < 0.35)
    const said = here.get(draft) ?? new Set<string>()
    here.set(draft, said)
    const fresh = (general ? all : own).filter((text) => !said.has(text))
    const list = fresh.length > 0 ? fresh : [...own, ...all]
    const often = (text: string): number => (text.length <= SHORT ? 0 : (times.get(text) ?? 0))
    const least = Math.min(...list.map(often))
    const text = chance.pick(list.filter((each) => often(each) === least))
    times.set(text, (times.get(text) ?? 0) + 1)
    said.add(text)
    return filled(draft, person)(text)
  }
}

/** What needs no reason, so a few words for any request will do. */
const FREE: ReadonlySet<PhraseKind> = new Set(['approve', 'vote', 'withdraw'])
