// Issue #295, DE-4, AS-1, WF-1: a trip goes to the traveller's own manager, to
// research compliance when it leaves the country, and to accounts payable
// above a limit.

import type { FlowDefinition, Section } from '../../../engine/definition.js'
import type { Cast } from '../people.js'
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

const trip: Section = {
  key: 'trip',
  fields: [
    must('text', 'trip', 'Event or reason for travel'),
    department,
    must('text', 'destination', 'Destination city'),
    must('radio', 'region', 'Travel region', ['In state', 'Domestic', 'International']),
    may('text', 'country', 'Country'),
    must('date', 'departs', 'Departure date'),
    must('date', 'returns', 'Return date'),
    must('long-text', 'purpose', 'University business to be conducted'),
  ],
}

const international: Section = {
  key: 'international_travel',
  fields: [
    may(
      'yes-no',
      'carries_equipment',
      'Will University equipment or research data leave the country?'
    ),
    may('text', 'emergency_contact', 'Emergency contact during travel'),
    may('phone', 'emergency_phone', 'Emergency contact phone'),
  ],
}

function cost(limit: number): Section {
  return {
    key: 'estimated_cost',
    fields: [
      help(
        'limit_help',
        `Up to ${limit} the approval of your manager is sufficient. Above ${limit} Accounts Payable reviews the estimate as well.`
      ),
      must('money', 'airfare', 'Airfare or ground transport'),
      must('money', 'lodging', 'Lodging'),
      must('money', 'meals', 'Meals and incidentals'),
      must('money', 'registration', 'Registration fees'),
      must('money', 'total', 'Total estimated cost'),
      must('radio', 'payment', 'Method of payment', ['University travel card', 'Reimbursement']),
      must('select', 'fund_type', 'Funding source', FUNDING),
      costCenter,
      may('file', 'itinerary', 'Itinerary or fare quotation'),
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
    title: '{destination}, {leaves}',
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
            fields: [may('text', 'coverage', 'Coverage of duties during the absence')],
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
                  { var: 'leaves' },
                  ' is approved. No. ',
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
  title: 'Travel authorization',
  subject: 'trip',
  owner: 'robert',
  definition: definition(TRAVEL_LIMIT),
  earlier: definition(FIRST_TRAVEL_LIMIT),
}
