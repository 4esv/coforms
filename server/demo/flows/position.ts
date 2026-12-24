// Issue #295, DE-4, WF-1, AS-7: a new or vacant position goes to the manager,
// to the dean of the college, to human resources and to a committee whose
// members all decide.

import type { Rule, Section } from '../../../engine/definition.js'
import {
  ARTS_AND_SCIENCES,
  costCenter,
  DAY,
  DECISION,
  type DemoFlow,
  department,
  ENGINEERING,
  FUNDING,
  is,
  isNoneOf,
  isNot,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
} from './parts.js'

const position: Section = {
  key: 'position',
  fields: [
    must('text', 'position_title', 'Position title'),
    department,
    must('select', 'employee_group', 'Employee group', [
      'Faculty',
      'Professional staff',
      'Support staff',
      'Research staff',
    ]),
    must('radio', 'request_type', 'Type of request', ['New position', 'Replacement', 'Extension']),
    may('text', 'incumbent', 'Previous incumbent and last day'),
    must('number', 'fte', 'Full-time equivalent, for example 1.0'),
    must('date', 'start_date', 'Proposed start date'),
    may('date', 'end_date', 'End date of a fixed-term position'),
  ],
}

const pay: Section = {
  key: 'compensation',
  fields: [
    must('money', 'salary_minimum', 'Salary range, minimum'),
    must('money', 'salary_maximum', 'Salary range, maximum'),
    must('select', 'fund_type', 'Funding source', FUNDING),
    costCenter,
  ],
}

const need: Section = {
  key: 'justification',
  fields: [
    must('long-text', 'justification', 'Justification and consequence of not filling'),
    may('user', 'hiring_manager', 'Hiring manager'),
    may('file', 'position_description', 'Position description'),
  ],
}

const request = [position, pay, need]
const read = request.map(shownSection)
const newOnly: Rule = {
  when: is('request_type', 'New position'),
  effect: 'hide',
  targets: ['incumbent'],
}

const classification: Section = {
  key: 'classification',
  fields: [
    must('select', 'pay_grade', 'Pay grade', [
      'F2',
      'F3',
      'F4',
      'P3',
      'P4',
      'P5',
      'S2',
      'S3',
      'R2',
    ]),
    may('long-text', 'hr_note', 'Classification note'),
  ],
}

const dean = (key: string, person: string, departments: readonly string[]) =>
  ({
    key,
    targets: [{ user: person }],
    sections: read,
    outcomes: ['approve', 'reject', 'send_back'],
    transitions: REJECTION,
    skipWhen: isNoneOf('department', departments),
    rules: [newOnly],
    reminderMinutes: 3 * DAY,
    deadlineMinutes: 7 * DAY,
  }) as const

export const position_: DemoFlow = {
  key: 'position-request',
  title: 'Position request',
  subject: 'position_title',
  owner: 'patricia',
  definition: (cast) => ({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          newOnly,
          {
            when: isNot('request_type', 'New position'),
            effect: 'require',
            targets: ['incumbent'],
          },
        ],
      },
      {
        key: 'manager_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [newOnly],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      dean('dean_of_engineering', cast.user('william'), ENGINEERING),
      dean('dean_of_arts_and_sciences', cast.user('vivian'), ARTS_AND_SCIENCES),
      {
        key: 'classification',
        targets: [{ team: cast.team('human-resources') }],
        sections: [...read, classification],
        editable: keysOf(classification),
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [newOnly],
        takeover: 'after-idle',
        idleMinutes: 480,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 7 * DAY,
      },
      {
        key: 'position_control',
        targets: [{ group: cast.group('positions') }],
        sections: [...read, shownSection(classification)],
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        completion: 'all',
        rules: [newOnly],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
    ],
  }),
}
