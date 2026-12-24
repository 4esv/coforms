// Issue #295, DE-4, AS-1, WF-1: a trip goes to the traveller's own manager, to
// research compliance when it leaves the country, and to accounts payable
// above a limit.

import type { FlowDefinition, Section } from '../../../engine/definition.js'
import type { Cast } from '../people.js'
import { SECOND_VERSION } from '../script.js'
import {
  above,
  costCenter,
  DAY,
  type DemoFlow,
  department,
  FUNDING,
  help,
  is,
  isNot,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
  upTo,
} from './parts.js'

/** Up to this amount the manager's approval is enough. The first version had a lower limit. */
export const TRAVEL_LIMIT = 2000
export const FIRST_TRAVEL_LIMIT = 1000
/** The limit of the draft that finance has not published. */
const NEXT_TRAVEL_LIMIT = 2500

const trip: Section = {
  key: 'trip',
  fields: [
    must('text', 'trip', 'Event or reason'),
    department,
    must('text', 'destination', 'Destination'),
    must('radio', 'region', 'Region', ['In state', 'Domestic', 'International']),
    may('text', 'country', 'Country'),
    must('date', 'departs', 'Departure date'),
    must('date', 'returns', 'Return date'),
    must('long-text', 'purpose', 'Business purpose'),
  ],
}

const international: Section = {
  key: 'international_travel',
  fields: [
    may('yes-no', 'carries_equipment', 'Equipment or data taken abroad'),
    may('text', 'emergency_contact', 'Emergency contact'),
    may('phone', 'emergency_phone', 'Emergency phone'),
  ],
}

function cost(limit: number): Section {
  return {
    key: 'estimated_cost',
    fields: [
      help(
        'limit_help',
        `Up to $${limit.toLocaleString('en-US')} the approval of your manager is enough. Above that, Accounts Payable reviews the estimate too.`
      ),
      must('money', 'airfare', 'Airfare or ground travel'),
      must('money', 'lodging', 'Lodging'),
      must('money', 'meals', 'Meals and incidentals'),
      must('money', 'registration', 'Registration'),
      must('money', 'total', 'Estimated total'),
      must('radio', 'payment', 'Payment method', ['University travel card', 'Reimbursement']),
      must('select', 'fund_type', 'Funding source', FUNDING),
      costCenter,
      may('file', 'itinerary', 'Agenda or itinerary'),
    ],
  }
}

function definition(limit: number): (cast: Cast) => FlowDefinition {
  const request = [trip, international, cost(limit)]
  const read = request.map(shownSection)
  const abroad = isNot('region', 'International')
  const athome = [
    { when: abroad, effect: 'hide', targets: ['country'] },
    { when: abroad, effect: 'skip', targets: ['section:international_travel'] },
  ] as const
  return (cast) => ({
    schemaVersion: 2,
    undoHours: 72,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          ...athome,
          {
            when: is('region', 'International'),
            effect: 'require',
            targets: ['country', 'carries_equipment', 'emergency_contact'],
          },
          { when: above('total', limit), effect: 'require', targets: ['itinerary'] },
        ],
      },
      {
        key: 'manager_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: [
          ...read,
          {
            key: 'absence',
            fields: [may('text', 'coverage', 'Covered by')],
          },
        ],
        editable: ['coverage'],
        outcomes: ['approve', 'reject', 'send_back'],
        calls: [
          {
            operation: 'chat.message',
            outcomes: ['approve'],
            params: {
              text: {
                cat: [
                  'Trip to ',
                  { var: 'destination' },
                  ' from ',
                  { var: 'departs' },
                  ' is approved. ',
                  { var: 'context.number' },
                  '\n',
                  { var: 'context.link' },
                ],
              },
            },
          },
        ],
        transitions: REJECTION,
        rules: athome,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
        escalationTargets: [{ user: cast.user('robert') }],
      },
      {
        key: 'export_control_review',
        targets: [{ team: cast.team('research-compliance') }],
        sections: [
          ...read,
          {
            key: 'export_control',
            fields: [
              must('checkbox', 'screening_done', 'Destination and equipment screened'),
              may('long-text', 'compliance_note', 'Instructions to the traveller'),
            ],
          },
        ],
        editable: ['screening_done', 'compliance_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: isNot('region', 'International'),
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'cost_review',
        targets: [{ team: cast.team('payables') }],
        sections: [
          ...read,
          {
            key: 'approved_estimate',
            fields: [
              must('money', 'approved_amount', 'Approved amount'),
              may('long-text', 'payables_note', 'Note to the traveller'),
            ],
          },
        ],
        editable: ['approved_amount', 'payables_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: upTo('total', limit),
        rules: athome,
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
    ],
  })
}

export const travel: DemoFlow = {
  key: 'travel-authorization',
  title: 'Travel request',
  subject: 'trip',
  owner: 'robert',
  definition: definition(TRAVEL_LIMIT),
  earlier: { definition: definition(FIRST_TRAVEL_LIMIT), until: SECOND_VERSION },
  next: definition(NEXT_TRAVEL_LIMIT),
}
