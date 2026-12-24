// Issue #295, DE-4, AS-2, AS-3, SE-4: facilities assigns a work request, does
// the work, and the person who asked confirms it.

import type { Section } from '../../../engine/definition.js'
import {
  DAY,
  type DemoFlow,
  department,
  help,
  is,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
} from './parts.js'

export const BUILDINGS = [
  'Whitlock Engineering Center',
  'Structures Laboratory',
  'Garrison Hall of Chemistry',
  'Aldrich Hall',
  'Administration Building',
  'Main Library',
  'Student Services Building',
  'Central Receiving',
] as const

const location: Section = {
  key: 'location',
  fields: [
    must('text', 'summary', 'Summary of the work'),
    department,
    must('select', 'building', 'Building', BUILDINGS),
    must('text', 'room', 'Room or area'),
  ],
}

const work: Section = {
  key: 'work_requested',
  fields: [
    help(
      'emergency_help',
      'For a gas leak, flooding or a power failure, call the Facilities control room at any hour. Do not use this form.'
    ),
    must('select', 'category', 'Category', [
      'Electrical',
      'Plumbing',
      'Heating and cooling',
      'Carpentry',
      'Locks and access',
      'Moving and setup',
      'Safety equipment',
    ]),
    must('radio', 'priority', 'Priority', ['Routine', 'Urgent', 'Safety concern']),
    must('long-text', 'description', 'Description of the work'),
    must('multi-select', 'access_times', 'Times when the area is available', [
      'Mornings',
      'Afternoons',
      'After hours',
      'Weekends',
    ]),
    may('phone', 'site_phone', 'Phone of the site contact'),
    may('file', 'photo', 'Photograph or drawing'),
    must('yes-no', 'chargeable', 'Is this an improvement that your department pays for?'),
    may('text', 'cost_center', 'Cost center'),
  ],
}

const request = [location, work]
const read = request.map(shownSection)
const free = { when: is('chargeable', 'no'), effect: 'hide', targets: ['cost_center'] } as const

const assignment: Section = {
  key: 'assignment',
  fields: [
    must('text', 'work_order', 'Work order number'),
    must('select', 'trade', 'Assigned trade', [
      'Electrical shop',
      'Plumbing shop',
      'Mechanical shop',
      'Carpentry shop',
      'Lock shop',
      'Contractor',
    ]),
    must('date', 'scheduled_for', 'Scheduled for'),
    may('money', 'estimate', 'Estimated cost'),
  ],
}

const COMPLETION = ['completed_on', 'labor_hours', 'materials', 'completion_note'] as const

export const facilities: DemoFlow = {
  key: 'facilities-request',
  title: 'Facilities work request',
  subject: 'summary',
  owner: 'carlos',
  definition: (cast) => ({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          free,
          { when: is('chargeable', 'yes'), effect: 'require', targets: ['cost_center'] },
        ],
      },
      {
        key: 'assignment',
        targets: [{ team: cast.team('facilities') }],
        sections: [...read, assignment],
        editable: keysOf(assignment),
        outcomes: ['assign', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [free],
        takeover: 'after-idle',
        idleMinutes: 120,
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
        escalationTargets: [{ user: cast.user('carlos') }],
      },
      {
        key: 'cost_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: [...read, shownSection(assignment)],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: is('chargeable', 'no'),
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'work',
        targets: [{ team: cast.team('facilities') }],
        sections: [
          ...read,
          shownSection(assignment),
          {
            key: 'completion',
            fields: [
              must('date', 'completed_on', 'Work completed on'),
              must('number', 'labor_hours', 'Labor hours'),
              may('repeating', 'materials', 'Materials: description, quantity and cost'),
              may('long-text', 'completion_note', 'Completion note'),
              may('file', 'contractor_invoice', 'Invoice of the contractor'),
            ],
          },
        ],
        // The invoice shows only for work that a contractor did.
        visible: [...keysOf(...request, assignment), ...COMPLETION],
        editable: [...COMPLETION, 'contractor_invoice'],
        outcomes: ['complete', 'send_back'],
        rules: [
          free,
          { when: is('trade', 'Contractor'), effect: 'show', targets: ['contractor_invoice'] },
        ],
        takeover: 'always',
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 14 * DAY,
      },
      {
        key: 'confirmation',
        targets: [{ starter: 'starter' }],
        sections: [
          ...read,
          shownSection(assignment),
          {
            key: 'completion',
            fields: [
              may('date', 'completed_on', 'Work completed on'),
              may('long-text', 'completion_note', 'Completion note'),
            ],
          },
          {
            key: 'confirmation',
            fields: [
              must('radio', 'satisfaction', 'Result of the work', [
                'Resolved',
                'Resolved with follow-up',
              ]),
              may('long-text', 'follow_up', 'Follow-up required'),
            ],
          },
        ],
        editable: ['satisfaction', 'follow_up'],
        outcomes: ['confirm', 'reopen'],
        transitions: { reopen: { to: 'work', comment: 'required' } },
        rules: [
          free,
          { when: is('chargeable', 'no'), effect: 'collapse', targets: ['section:assignment'] },
        ],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
    ],
  }),
}
