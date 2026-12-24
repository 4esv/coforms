// Issue #295, DE-4, AS-1, AS-3, WF-2: access to a system goes to the manager,
// to the data owner that the request names, and to information security, which
// can escalate it.

import type { Rule, Section } from '../../../engine/definition.js'
import {
  DAY,
  DECISION,
  type DemoFlow,
  department,
  help,
  is,
  isNot,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
} from './parts.js'

export const SYSTEMS = [
  'Student information system',
  'Financial system',
  'Human resources system',
  'Research administration system',
  'Document management system',
  'Data warehouse',
] as const

const access: Section = {
  key: 'access',
  fields: [
    must('text', 'summary', 'Summary of the access required'),
    must('user', 'access_for', 'Access is for'),
    department,
    must('select', 'system', 'System', SYSTEMS),
    must('radio', 'access_level', 'Access level', ['Read only', 'Standard user', 'Administrator']),
    must('user', 'data_owner', 'Data owner of the system'),
    help(
      'owner_help',
      'The data owner of the student information system is the University Registrar. For the financial system it is the Director of Finance.'
    ),
  ],
}

const reason: Section = {
  key: 'business_need',
  fields: [
    must('long-text', 'business_need', 'Business need'),
    must('select', 'classification', 'Highest data classification', [
      'Public',
      'Internal',
      'Confidential',
      'Restricted',
    ]),
    must('radio', 'duration', 'Duration', ['Permanent', 'Temporary']),
    may('date', 'expires_on', 'Access ends on'),
    must('checkbox', 'training_complete', 'Security awareness training completed this year'),
  ],
}

const request = [access, reason]
const read = request.map(shownSection)
const permanent: Rule = {
  when: is('duration', 'Permanent'),
  effect: 'hide',
  targets: ['expires_on'],
}

export const access_: DemoFlow = {
  key: 'system-access',
  title: 'System access request',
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
        rules: [
          permanent,
          { when: is('duration', 'Temporary'), effect: 'require', targets: ['expires_on'] },
        ],
      },
      {
        key: 'manager_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [permanent],
        reminderMinutes: DAY,
        deadlineMinutes: 4 * DAY,
      },
      {
        key: 'data_owner_approval',
        targets: [{ field: 'data_owner' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: is('classification', 'Public'),
        rules: [permanent],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'security_review',
        targets: [{ team: cast.team('information-security') }],
        sections: [
          ...read,
          {
            key: 'security_assessment',
            fields: [
              must('radio', 'least_privilege', 'Least privilege assessment', [
                'Access level is appropriate',
                'Reduced access recommended',
              ]),
              may('long-text', 'security_note', 'Security note'),
            ],
          },
        ],
        editable: ['least_privilege', 'security_note'],
        outcomes: ['approve', 'approve_with_conditions', 'escalate', 'reject', 'send_back'],
        transitions: { ...DECISION, escalate: { to: 'ciso_approval', comment: 'required' } },
        rules: [permanent],
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
        escalationTargets: [{ user: cast.user('michael') }],
      },
      {
        key: 'ciso_approval',
        targets: [{ user: cast.user('michael') }],
        sections: read,
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        skipWhen: isNot('access_level', 'Administrator'),
        rules: [permanent],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'provisioning',
        targets: [{ team: cast.team('identity-management') }],
        sections: [
          ...read,
          {
            key: 'provisioning',
            fields: [
              must('text', 'role_assigned', 'Role assigned'),
              must('date', 'review_date', 'Next access review'),
            ],
          },
        ],
        editable: ['role_assigned', 'review_date'],
        outcomes: ['complete', 'send_back'],
        rules: [permanent],
        takeover: 'always',
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
      },
    ],
  }),
}
