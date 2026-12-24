// Issue #295, DE-4, WF-1, AS-7, FM-8: a contract is reviewed by legal affairs,
// by information security when it shares data, by a committee above a value,
// and signed by the officer whose authority covers it.

import type { Section } from '../../../engine/definition.js'
import {
  above,
  DAY,
  DECISION,
  type DemoFlow,
  department,
  help,
  is,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
  signature,
  upTo,
} from './parts.js'

export const SIGNATORY_LIMIT = 100_000
export const COMMITTEE_LIMIT = 250_000

const agreement: Section = {
  key: 'agreement',
  fields: [
    must('text', 'agreement_title', 'Title of the agreement'),
    must('text', 'counterparty', 'Counterparty'),
    department,
    must('select', 'agreement_type', 'Type of agreement', [
      'Services agreement',
      'Software license',
      'Lease',
      'Data use agreement',
      'Affiliation agreement',
      'Amendment or renewal',
    ]),
    must('money', 'value', 'Total value over the term'),
    must('date', 'term_start', 'Start of the term'),
    must('date', 'term_end', 'End of the term'),
  ],
}

const terms: Section = {
  key: 'terms',
  fields: [
    must('yes-no', 'auto_renewal', 'Does the agreement renew automatically?'),
    may('number', 'notice_days', 'Notice to cancel, in days'),
    must('yes-no', 'shares_data', 'Does the counterparty receive University data?'),
    must('radio', 'paper', 'Whose template is used?', ['University', 'Counterparty']),
    may('long-text', 'known_issues', 'Terms that need attention'),
  ],
}

const files: Section = {
  key: 'documents',
  fields: [
    help(
      'draft_help',
      'Attach an editable draft. Legal Affairs returns its changes in the same file.'
    ),
    must('file', 'draft', 'Draft agreement'),
    may('user', 'contract_manager', 'Contract manager after signature'),
  ],
}

const request = [agreement, terms, files]
const read = request.map(shownSection)
const noRenewal = {
  when: is('auto_renewal', 'no'),
  effect: 'hide',
  targets: ['notice_days'],
} as const

const legal: Section = {
  key: 'legal_review',
  fields: [
    must('radio', 'legal_risk', 'Legal risk', ['Low', 'Moderate', 'High']),
    must('long-text', 'legal_summary', 'Summary of the review'),
    may('file', 'reviewed_draft', 'Reviewed draft'),
  ],
}

const officer = (key: string, person: string, title: string) => ({
  key,
  targets: [{ user: person }],
  sections: [
    ...read,
    shownSection(legal),
    {
      key: 'execution',
      fields: [
        signature(
          `${key}_signature`,
          `Signature of the ${title}`,
          'I sign this agreement for the University within my delegated authority.'
        ),
      ],
    },
  ],
  editable: [`${key}_signature`],
  outcomes: ['approve', 'reject', 'send_back'],
  transitions: REJECTION,
  rules: [noRenewal],
  reminderMinutes: 3 * DAY,
  deadlineMinutes: 7 * DAY,
})

export const contract: DemoFlow = {
  key: 'contract-review',
  title: 'Contract review',
  subject: 'agreement_title',
  owner: 'caroline',
  definition: (cast) => ({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          noRenewal,
          { when: is('auto_renewal', 'yes'), effect: 'require', targets: ['notice_days'] },
        ],
      },
      {
        key: 'department_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [noRenewal],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'legal_review',
        targets: [{ team: cast.team('legal-affairs') }],
        sections: [...read, legal],
        editable: keysOf(legal),
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        rules: [noRenewal],
        takeover: 'after-idle',
        idleMinutes: 480,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
      {
        key: 'security_review',
        targets: [{ team: cast.team('information-security') }],
        sections: [
          ...read,
          {
            key: 'data_protection',
            fields: [
              must('checkbox', 'data_terms', 'Data protection terms are included'),
              must('long-text', 'security_findings', 'Findings'),
            ],
          },
        ],
        editable: ['data_terms', 'security_findings'],
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        skipWhen: is('shares_data', 'no'),
        rules: [noRenewal],
        takeover: 'after-idle',
        idleMinutes: 480,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 7 * DAY,
      },
      {
        key: 'review_committee',
        targets: [{ group: cast.group('contracts') }],
        sections: [...read, shownSection(legal)],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        completion: 'all',
        skipWhen: upTo('value', COMMITTEE_LIMIT),
        rules: [noRenewal],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
      {
        ...officer('director_signature', cast.user('robert'), 'Director of Finance'),
        skipWhen: above('value', SIGNATORY_LIMIT),
      },
      {
        ...officer('executive_signature', cast.user('catherine'), 'Vice President'),
        skipWhen: upTo('value', SIGNATORY_LIMIT),
      },
    ],
  }),
}
