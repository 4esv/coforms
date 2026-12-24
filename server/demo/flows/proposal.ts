// Issue #295, DE-4, WF-1, FM-8: a research proposal is reviewed and signed
// before the University submits it to the sponsor.

import type { Section } from '../../../engine/definition.js'
import {
  ARTS_AND_SCIENCES,
  DAY,
  type DemoFlow,
  department,
  ENGINEERING,
  help,
  is,
  isNoneOf,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
  signature,
} from './parts.js'

const proposal: Section = {
  key: 'proposal',
  fields: [
    must('text', 'proposal_title', 'Proposal title'),
    department,
    must('user', 'investigator', 'Principal investigator'),
    may('repeating', 'co_investigators', 'Co-investigators: name, department and effort'),
    must('text', 'sponsor', 'Sponsor'),
    must('select', 'proposal_type', 'Type of proposal', [
      'New',
      'Renewal',
      'Continuation',
      'Supplement',
      'Subaward',
    ]),
    must('date', 'sponsor_deadline', 'Sponsor deadline'),
  ],
}

const budget: Section = {
  key: 'budget',
  fields: [
    help(
      'rate_help',
      'The negotiated indirect cost rate is 54.5 percent on campus and 26 percent off campus.'
    ),
    must('date', 'period_start', 'Project start date'),
    must('date', 'period_end', 'Project end date'),
    must('money', 'direct_costs', 'Direct costs'),
    must('number', 'indirect_rate', 'Indirect cost rate, percent'),
    must('money', 'total', 'Total requested'),
    must('yes-no', 'cost_share', 'Does the proposal commit cost sharing?'),
    may('money', 'cost_share_amount', 'Cost sharing amount'),
  ],
}

const compliance: Section = {
  key: 'compliance',
  fields: [
    must('yes-no', 'needs_compliance', 'Does the project involve a regulated activity?'),
    may('multi-select', 'regulated_activities', 'Regulated activities', [
      'Human subjects',
      'Animal subjects',
      'Hazardous materials',
      'Export-controlled technology',
    ]),
  ],
}

const documents: Section = {
  key: 'documents',
  fields: [
    must('file', 'narrative', 'Project narrative'),
    must('file', 'budget_file', 'Detailed budget and justification'),
  ],
}

const request = [proposal, budget, compliance, documents]
const read = request.map(shownSection)
const optional = [
  { when: is('cost_share', 'no'), effect: 'hide', targets: ['cost_share_amount'] },
  { when: is('needs_compliance', 'no'), effect: 'hide', targets: ['regulated_activities'] },
] as const

const dean = (key: string, person: string, departments: readonly string[]) =>
  ({
    key,
    targets: [{ user: person }],
    sections: [
      ...read,
      {
        key: 'endorsement',
        fields: [
          signature(
            `${key}_signature`,
            'Signature of the Dean',
            'The college supports this proposal and the commitments in its budget.'
          ),
        ],
      },
    ],
    editable: [`${key}_signature`],
    outcomes: ['approve', 'reject', 'send_back'],
    transitions: REJECTION,
    skipWhen: isNoneOf('department', departments),
    rules: optional,
    reminderMinutes: 3 * DAY,
    deadlineMinutes: 5 * DAY,
  }) as const

export const proposal_: DemoFlow = {
  key: 'research-proposal',
  title: 'Research proposal routing',
  subject: 'proposal_title',
  owner: 'helen',
  definition: (cast) => ({
    schemaVersion: 2,
    finalStep: 'sponsor_submission',
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          ...optional,
          { when: is('cost_share', 'yes'), effect: 'require', targets: ['cost_share_amount'] },
          {
            when: is('needs_compliance', 'yes'),
            effect: 'require',
            targets: ['regulated_activities'],
          },
        ],
      },
      {
        key: 'department_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [
          ...optional,
          {
            when: is('needs_compliance', 'no'),
            effect: 'collapse',
            targets: ['section:compliance'],
          },
        ],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      dean('dean_of_engineering', cast.user('william'), ENGINEERING),
      dean('dean_of_arts_and_sciences', cast.user('vivian'), ARTS_AND_SCIENCES),
      {
        key: 'compliance_review',
        targets: [{ team: cast.team('research-compliance') }],
        sections: [
          ...read,
          {
            key: 'compliance_assessment',
            fields: [
              must('checkbox', 'protocols_verified', 'Protocols approved or in review'),
              may('text', 'protocol_numbers', 'Protocol numbers'),
            ],
          },
        ],
        editable: ['protocols_verified', 'protocol_numbers'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: is('needs_compliance', 'no'),
        rules: [optional[0]],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'sponsored_programs_review',
        targets: [{ team: cast.team('research-administration') }],
        sections: [
          ...read,
          {
            key: 'proposal_review',
            fields: [
              must('checkbox', 'budget_checked', 'Budget and indirect cost rate verified'),
              must('checkbox', 'guidelines_checked', 'Sponsor guidelines verified'),
              may('long-text', 'review_note', 'Review note'),
            ],
          },
        ],
        editable: ['budget_checked', 'guidelines_checked', 'review_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: optional,
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: DAY,
        deadlineMinutes: 4 * DAY,
        escalationTargets: [{ user: cast.user('helen') }],
      },
      {
        key: 'sponsor_submission',
        targets: [{ team: cast.team('research-administration') }],
        sections: [
          ...read,
          {
            key: 'submission',
            fields: [
              must('text', 'sponsor_reference', 'Sponsor reference number'),
              must('date', 'submitted_on', 'Submitted to the sponsor on'),
            ],
          },
        ],
        editable: ['sponsor_reference', 'submitted_on'],
        outcomes: ['submit', 'send_back'],
        rules: optional,
        takeover: 'always',
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
      },
    ],
  }),
}
