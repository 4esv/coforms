// Issue #295, DE-4, WF-1, WF-2: an exception to a policy goes to the office
// that owns the policy, and to the vice president when it lasts.

import type { Section } from '../../../engine/definition.js'
import {
  DAY,
  DECISION,
  type DemoFlow,
  department,
  help,
  isNot,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
  signature,
} from './parts.js'

const exception: Section = {
  key: 'exception',
  fields: [
    must('text', 'summary', 'Exception requested'),
    department,
    must('radio', 'policy_area', 'Policy area', [
      'Information security',
      'Procurement',
      'Human resources',
    ]),
    must('text', 'policy_section', 'Policy and section'),
    must('long-text', 'reason', 'Reason that the policy cannot be met'),
  ],
}

const risk: Section = {
  key: 'risk',
  fields: [
    must('long-text', 'risk', 'Risk to the University'),
    must('long-text', 'controls', 'Compensating controls'),
    must('radio', 'term', 'Term of the exception', ['Up to 90 days', 'Up to one year']),
    must('date', 'ends_on', 'Exception ends on'),
    help(
      'term_help',
      'An exception of more than 90 days needs the approval of the Vice President.'
    ),
    may('file', 'evidence', 'Supporting document'),
  ],
}

const request = [exception, risk]
const read = request.map(shownSection)

const recommendation: Section = {
  key: 'recommendation',
  fields: [
    must('radio', 'risk_rating', 'Risk rating', ['Low', 'Moderate', 'High']),
    must('long-text', 'recommendation', 'Recommendation of the policy owner'),
  ],
}

const owner = (key: string, area: string, target: { user: string } | { team: string }) => ({
  key,
  targets: [target],
  sections: [...read, recommendation],
  editable: keysOf(recommendation),
  outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
  transitions: DECISION,
  skipWhen: isNot('policy_area', area),
  reminderMinutes: 3 * DAY,
  deadlineMinutes: 7 * DAY,
})

export const exception_: DemoFlow = {
  key: 'policy-exception',
  title: 'Policy exception',
  subject: 'summary',
  owner: 'michael',
  definition: (cast) => ({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
      },
      {
        key: 'manager_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      owner('security_policy_review', 'Information security', {
        team: cast.team('information-security'),
      }),
      owner('procurement_policy_review', 'Procurement', { user: cast.user('angela') }),
      owner('employment_policy_review', 'Human resources', { team: cast.team('human-resources') }),
      {
        key: 'executive_approval',
        targets: [{ user: cast.user('catherine') }],
        sections: [
          ...read,
          shownSection(recommendation),
          {
            key: 'authorization',
            fields: [
              signature(
                'executive_signature',
                'Signature of the Vice President',
                'I accept the residual risk of this exception for its term.'
              ),
            ],
          },
        ],
        editable: ['executive_signature'],
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        skipWhen: isNot('term', 'Up to one year'),
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 7 * DAY,
      },
    ],
  }),
}
