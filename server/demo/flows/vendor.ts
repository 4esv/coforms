// Issue #295, DE-4, WF-1, FM-2: a new vendor is screened by accounts payable,
// by information security when it handles University data, and by the director
// of procurement above a yearly spend.

import type { FlowDefinition, Rule, Section, Target } from '../../../engine/definition.js'
import type { Cast } from '../people.js'
import { VENDOR_VERSION } from '../script.js'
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
    must('text', 'legal_name', 'Legal name'),
    may('text', 'trading_name', 'Trading name'),
    must('select', 'vendor_type', 'Entity type', [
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
      'Leave bank details out. Accounts Payable collects them from the vendor and verifies them by phone.'
    ),
  ],
}

const engagement: Section = {
  key: 'engagement',
  fields: [
    department,
    must('long-text', 'services', 'Goods or services'),
    must('money', 'annual_spend', 'Annual spend'),
    must('yes-no', 'handles_data', 'University data access'),
    may('multi-select', 'data_types', 'Data types', [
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
    must('file', 'tax_form', 'Tax form'),
    may('file', 'insurance_certificate', 'Certificate of insurance'),
    may('file', 'security_questionnaire', 'Security questionnaire'),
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
    must('radio', 'sanctions_result', 'Sanctions screening', [
      'No match',
      'Possible match, cleared',
      'Match',
    ]),
    must('radio', 'duplicate_check', 'Duplicate check', ['No duplicate', 'Merged record']),
  ],
}

/** The form, with the people who approve a vendor above the yearly spend. */
function definition(approver: (cast: Cast) => Target): (cast: Cast) => FlowDefinition {
  return (cast) => ({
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
        targets: [approver(cast)],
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
              must('checkbox', 'bank_verified', 'Bank details verified by phone'),
            ],
          },
        ],
        editable: ['vendor_number', 'payment_terms', 'bank_verified'],
        outcomes: ['activate', 'send_back'],
        calls: [
          {
            operation: 'accounting.create-vendor',
            params: {
              number: { var: 'vendor_number' },
              name: { var: 'legal_name' },
              terms: { var: 'payment_terms' },
            },
            outcomes: ['activate'],
          },
        ],
        rules: [noData],
        takeover: 'always',
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
    ],
  })
}

export const vendor: DemoFlow = {
  key: 'vendor-onboarding',
  title: 'Vendor onboarding',
  subject: 'legal_name',
  owner: 'thomas',
  definition: definition((cast) => ({ user: cast.user('angela') })),
  earlier: {
    definition: definition((cast) => ({ team: cast.team('procurement') })),
    until: VENDOR_VERSION,
  },
}
