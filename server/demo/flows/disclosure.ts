// Issue #295, DE-4, WF-2, AS-7, FM-8: a disclosure of outside interests ends
// at the review, or gets a management plan from a committee that the person
// who disclosed it accepts.

import type { Section } from '../../../engine/definition.js'
import type { Transitions } from '../../../engine/transitions.js'
import {
  DAY,
  type DemoFlow,
  department,
  help,
  is,
  keysOf,
  may,
  must,
  shownSection,
  signature,
} from './parts.js'

const disclosure: Section = {
  key: 'disclosure',
  fields: [
    must('text', 'subject', 'Subject of the disclosure'),
    department,
    must('radio', 'disclosure_type', 'Type of disclosure', [
      'Annual',
      'New interest',
      'Change to an earlier disclosure',
    ]),
    must('yes-no', 'has_interest', 'Do you have an outside interest or activity to disclose?'),
  ],
}

const interests: Section = {
  key: 'outside_interests',
  fields: [
    may('repeating', 'interests', 'Interests: organization, relationship and yearly value'),
    may('multi-select', 'relationship', 'Nature of the interest', [
      'Paid consulting',
      'Board membership',
      'Equity ownership',
      'Intellectual property',
      'Family member employed',
      'Outside teaching',
    ]),
    may('yes-no', 'does_business', 'Does the organization do business with the University?'),
    may('long-text', 'overlap', 'Overlap with University duties'),
  ],
}

const certification: Section = {
  key: 'certification',
  fields: [
    help(
      'policy_help',
      'The conflict of interest policy requires an update within 30 days of a new interest.'
    ),
    signature(
      'discloser_signature',
      'Signature of the person who discloses',
      'This disclosure is complete and accurate to the best of my knowledge.'
    ),
  ],
}

const request = [disclosure, interests, certification]
const read = request.map(shownSection)
const none = {
  when: is('has_interest', 'no'),
  effect: 'hide',
  targets: ['section:outside_interests'],
} as const

const assessment: Section = {
  key: 'assessment',
  fields: [
    must('radio', 'conflict_level', 'Assessment', [
      'No conflict',
      'Potential conflict',
      'Actual conflict',
    ]),
    may('long-text', 'proposed_plan', 'Proposed management plan'),
  ],
}

/** The review ends a disclosure without a conflict; the committee can refuse the activity. */
const CLEARED: Transitions = { no_conflict: { end: 'no_conflict' } }
const NOT_PERMITTED: Transitions = {
  reject: { end: 'activity_not_permitted', comment: 'required' },
}

export const disclosure_: DemoFlow = {
  key: 'conflict-disclosure',
  title: 'Conflict of interest disclosure',
  subject: 'subject',
  owner: 'julia',
  definition: (cast) => ({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          none,
          {
            when: is('has_interest', 'yes'),
            effect: 'require',
            targets: ['interests', 'relationship', 'does_business', 'overlap'],
          },
        ],
      },
      {
        key: 'manager_review',
        targets: [{ 'manager-of': 'starter' }],
        sections: [
          ...read,
          {
            key: 'manager_statement',
            fields: [must('long-text', 'manager_statement', 'Statement of the manager')],
          },
        ],
        editable: ['manager_statement'],
        outcomes: ['forward', 'send_back'],
        skipWhen: is('has_interest', 'no'),
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 7 * DAY,
      },
      {
        key: 'compliance_review',
        targets: [{ team: cast.team('research-compliance') }],
        sections: [...read, assessment],
        editable: keysOf(assessment),
        outcomes: ['no_conflict', 'refer_to_committee', 'send_back'],
        transitions: CLEARED,
        rules: [none],
        takeover: 'after-idle',
        idleMinutes: 480,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
      {
        key: 'committee_decision',
        targets: [{ group: cast.group('conflicts') }],
        sections: [...read, shownSection(assessment)],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: NOT_PERMITTED,
        completion: { count: 3 },
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 14 * DAY,
      },
      {
        key: 'plan_acceptance',
        targets: [{ starter: 'starter' }],
        sections: [
          ...read,
          shownSection(assessment),
          {
            key: 'acceptance',
            fields: [
              signature(
                'plan_signature',
                'Acceptance of the management plan',
                'I will follow the management plan and report any change.'
              ),
            ],
          },
        ],
        editable: ['plan_signature'],
        outcomes: ['accept'],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
    ],
  }),
}
