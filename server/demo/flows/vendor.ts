// Issue #295, DE-4, WF-1, FM-2: a new vendor is screened by accounts payable,
// by information security when it handles University data, and by the director
// of procurement above a yearly spend.

import type { Rule, Section } from '../../../engine/definition.js'
import {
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
  upTo,
} from './parts.js'

export const SPEND_LIMIT = 50_000

const company: Section = {
  key: 'company',
  fields: [
    must('text', 'legal_name', 'Legal name of the vendor'),
    may('text', 'trading_name', 'Trading name, if different'),
    must('select', 'vendor_type', 'Type of entity', [
      'Corporation',
      'Partnership',
      'Sole proprietor',
      'Nonprofit organization',
      'Government agency',
    ]),
    must('text', 'registered_address', 'Registered address'),
    must('text', 'country', 'Country of registration'),
  ],
}

const contact: Section = {
  key: 'vendor_contact',
  fields: [
    must('text', 'contact_name', 'Contact person'),
    must('email', 'contact_email', 'Contact email'),
    may('phone', 'contact_phone', 'Contact phone'),
    help(
      'bank_help',
      'Do not enter bank details here. Accounts Payable collects them from the vendor and verifies them by telephone.'
    ),
  ],
}

const engagement: Section = {
  key: 'engagement',
  fields: [
    department,
    must('long-text', 'services', 'Goods or services to be provided'),
    must('money', 'annual_spend', 'Estimated annual spend'),
    must('yes-no', 'handles_data', 'Will the vendor store or process University data?'),
    may('multi-select', 'data_types', 'Types of data', [
      'Student records',
      'Employee records',
      'Research data',
      'Payment card data',
      'Health information',
    ]),
  ],
}

const documents: Section = {
  key: 'documents',
  fields: [
    must('file', 'tax_form', 'Tax identification form'),
    may('file', 'insurance_certificate', 'Certificate of insurance'),
    may('file', 'security_questionnaire', 'Completed security questionnaire'),
  ],
}

const request = [company, contact, engagement, documents]
const read = request.map(shownSection)
const noData: Rule = {
  when: is('handles_data', 'no'),
  effect: 'hide',
  targets: ['data_types', 'security_questionnaire'],
}

const screening: Section = {
  key: 'screening',
  fields: [
    must('checkbox', 'tax_form_verified', 'Tax form matches the legal name'),
    must('radio', 'sanctions_result', 'Sanctions and debarment screening', [
      'No match',
      'Possible match, cleared',
      'Match',
    ]),
    must('radio', 'duplicate_check', 'Duplicate vendor check', ['No duplicate', 'Merged record']),
  ],
}

export const vendor: DemoFlow = {
  key: 'vendor-onboarding',
  title: 'Vendor onboarding',
  subject: 'legal_name',
  owner: 'thomas',
  definition: (cast) => ({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          noData,
          {
            when: is('handles_data', 'yes'),
            effect: 'require',
            targets: ['data_types', 'security_questionnaire'],
          },
        ],
      },
      {
        key: 'vendor_screening',
        targets: [{ team: cast.team('payables') }],
        sections: [...read, screening],
        editable: keysOf(screening),
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [noData],
        takeover: 'after-idle',
        idleMinutes: 240,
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
              must('radio', 'vendor_risk', 'Residual risk', ['Low', 'Moderate', 'High']),
              must('long-text', 'security_findings', 'Findings'),
            ],
          },
        ],
        editable: ['vendor_risk', 'security_findings'],
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        skipWhen: is('handles_data', 'no'),
        takeover: 'after-idle',
        idleMinutes: 480,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
      {
        key: 'procurement_approval',
        targets: [{ user: cast.user('angela') }],
        sections: [...read, shownSection(screening)],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: upTo('annual_spend', SPEND_LIMIT),
        rules: [noData],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'vendor_record',
        targets: [{ team: cast.team('payables') }],
        sections: [
          ...read,
          shownSection(screening),
          {
            key: 'record',
            fields: [
              must('text', 'vendor_number', 'Vendor number'),
              must('select', 'payment_terms', 'Payment terms', ['Net 30', 'Net 45', 'Net 60']),
              must('checkbox', 'bank_verified', 'Bank details verified by telephone'),
            ],
          },
        ],
        editable: ['vendor_number', 'payment_terms', 'bank_verified'],
        outcomes: ['activate', 'send_back'],
        rules: [noData],
        takeover: 'always',
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
    ],
  }),
}
