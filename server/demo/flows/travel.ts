// Issue #295, DE-4, AS-1, WF-1: a trip goes to the traveller's own manager, and
// to finance only above a limit.

import type { FlowDefinition, Section } from '../../../engine/definition.js'
import type { Cast } from '../people.js'
import { BUDGET_CODES, DAY, type DemoFlow, keysOf, REJECTION, shownSection } from './parts.js'

/** Up to this amount the manager's approval is enough. The first version had a lower limit. */
const LIMIT = 400
const FIRST_LIMIT = 250

const trip: Section = {
  key: 'trip',
  fields: [
    { key: 'destination', control: 'text', label: 'Where are you going?', required: true },
    {
      key: 'purpose',
      control: 'select',
      label: 'Purpose',
      options: [
        'Conference',
        'Training course',
        'Supplier or site visit',
        'Courier for a loan',
        'Outreach event',
      ],
      required: true,
    },
    { key: 'leaves', control: 'date', label: 'First day away', required: true },
    { key: 'returns', control: 'date', label: 'Last day away', required: true },
    {
      key: 'benefit',
      control: 'long-text',
      label: 'What will the museum get out of it?',
      required: true,
    },
  ],
}

function cost(limit: number): Section {
  return {
    key: 'cost',
    fields: [
      {
        key: 'limit_note',
        control: 'static',
        label: `Up to ${limit} your manager decides. Above ${limit} finance checks the budget too, so attach a quote.`,
      },
      { key: 'transport', control: 'money', label: 'Transport, both ways', required: true },
      { key: 'lodging', control: 'money', label: 'Lodging, all nights', required: true },
      {
        key: 'total',
        control: 'money',
        label: 'Estimated total, with fees and meals',
        required: true,
      },
      {
        key: 'paid_by',
        control: 'radio',
        label: 'How will it be paid?',
        options: ['Museum card', 'I pay and claim it back'],
        required: true,
      },
      {
        key: 'quote',
        control: 'file',
        label: `Quote or booking page (needed above ${limit})`,
      },
    ],
  }
}

function definition(limit: number): (cast: Cast) => FlowDefinition {
  return (cast) => ({
    schemaVersion: 2,
    title: '{destination}, {leaves}',
    undoHours: 72,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: [trip, cost(limit)],
        editable: keysOf(trip, cost(limit)),
        rules: [
          { when: { '>': [{ var: 'total' }, limit] }, effect: 'require', targets: ['quote'] },
        ],
      },
      {
        key: 'manager',
        targets: [{ 'manager-of': 'starter' }],
        sections: [
          shownSection(trip),
          shownSection(cost(limit)),
          {
            key: 'decision',
            fields: [
              {
                key: 'absence_cover',
                control: 'text',
                label: 'Who covers while they are away?',
              },
            ],
          },
        ],
        editable: ['absence_cover'],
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
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 5 * DAY,
        escalationTargets: [{ user: cast.user('dilys') }],
      },
      {
        key: 'finance',
        targets: [{ team: cast.team('finance') }],
        sections: [
          shownSection(trip),
          shownSection(cost(limit)),
          {
            key: 'budget',
            fields: [
              {
                key: 'budget_code',
                control: 'select',
                label: 'Budget code',
                options: BUDGET_CODES,
              },
              { key: 'approved_amount', control: 'money', label: 'Amount approved' },
              {
                key: 'finance_note',
                control: 'long-text',
                label: 'Note to the traveller',
                required: true,
              },
            ],
          },
        ],
        editable: ['budget_code', 'approved_amount', 'finance_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: { '<=': [{ var: 'total' }, limit] },
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 5 * DAY,
      },
    ],
  })
}

export const travel: DemoFlow = {
  key: 'travel-request',
  title: 'Travel request',
  owner: 'dilys',
  definition: definition(LIMIT),
  earlier: definition(FIRST_LIMIT),
}
