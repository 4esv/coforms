// Issue #295, DE-4, WF-1, WF-2: a purchase requisition goes to the head of the
// department and to procurement, and above two limits to finance and to the
// vice president. Procurement then issues the purchase order.

import type { Rule, Section } from '../../../engine/definition.js'
import {
  above,
  costCenter,
  DAY,
  DECISION,
  type DemoFlow,
  department,
  FUNDING,
  help,
  is,
  isNot,
  keysOf,
  may,
  must,
  REJECTION,
  shownSection,
  signature,
  upTo,
} from './parts.js'

/** Above these totals finance and the vice president approve too. */
export const FINANCE_LIMIT = 10_000
export const EXECUTIVE_LIMIT = 100_000

const requisition: Section = {
  key: 'requisition',
  fields: [
    must('text', 'title', 'Requisition title'),
    department,
    must('date', 'needed_by', 'Date required'),
    must('text', 'delivery_location', 'Delivery location'),
  ],
}

const vendor: Section = {
  key: 'vendor',
  fields: [
    must('text', 'vendor_name', 'Vendor'),
    must('radio', 'vendor_status', 'Vendor status', ['Active vendor', 'New vendor']),
    help(
      'vendor_help',
      'A new vendor needs an approved vendor onboarding request before a purchase order can be issued.'
    ),
    may('email', 'vendor_email', 'Vendor email for the purchase order'),
  ],
}

const items: Section = {
  key: 'line_items',
  fields: [
    must('repeating', 'lines', 'Line items: description, quantity and unit price'),
    must('money', 'total', 'Total including tax and freight'),
  ],
}

const funding: Section = {
  key: 'funding',
  fields: [
    must('select', 'fund_type', 'Funding source', FUNDING),
    costCenter,
    may('text', 'award_number', 'Sponsor award number'),
  ],
}

const justification: Section = {
  key: 'justification',
  fields: [
    must('long-text', 'business_purpose', 'Business purpose'),
    must('radio', 'sourcing', 'Sourcing method', [
      'Competitive quotations',
      'University contract',
      'Sole source',
    ]),
    may('long-text', 'sole_source_reason', 'Sole source justification'),
    help(
      'quotation_help',
      'Attach one quotation up to 10,000 and three quotations above 10,000. A purchase on a University contract needs the contract price sheet.'
    ),
    may('file', 'quotations', 'Quotations or price sheet'),
  ],
}

const request = [requisition, vendor, items, funding, justification]
const read = request.map(shownSection)

const conditions: readonly Rule[] = [
  { when: isNot('fund_type', 'Sponsored project'), effect: 'hide', targets: ['award_number'] },
  { when: isNot('sourcing', 'Sole source'), effect: 'hide', targets: ['sole_source_reason'] },
]

const review: Section = {
  key: 'procurement_review',
  fields: [
    must('select', 'commodity_code', 'Commodity code', [
      '1100 Laboratory equipment',
      '1200 Laboratory supplies',
      '2100 Computer hardware',
      '2200 Software and subscriptions',
      '3100 Furniture',
      '4100 Professional services',
      '5100 Maintenance and repair',
      '6100 Printing and publications',
    ]),
    may('long-text', 'procurement_note', 'Procurement note'),
  ],
}

export const purchase: DemoFlow = {
  key: 'purchase-requisition',
  title: 'Purchase requisition',
  subject: 'title',
  owner: 'angela',
  definition: (cast) => ({
    schemaVersion: 2,
    undoHours: 72,
    finalStep: 'purchase_order',
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: request,
        editable: keysOf(...request),
        rules: [
          ...conditions,
          {
            when: is('fund_type', 'Sponsored project'),
            effect: 'require',
            targets: ['award_number'],
          },
          {
            when: is('sourcing', 'Sole source'),
            effect: 'require',
            targets: ['sole_source_reason'],
          },
          { when: above('total', FINANCE_LIMIT), effect: 'require', targets: ['quotations'] },
        ],
      },
      {
        key: 'department_approval',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: conditions,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'procurement_review',
        targets: [{ team: cast.team('procurement') }],
        sections: [...read, review],
        editable: keysOf(review),
        outcomes: ['approve', 'escalate', 'reject', 'send_back'],
        // Procurement can ask finance about a purchase below the limit too.
        transitions: {
          ...REJECTION,
          escalate: { to: 'finance_approval', comment: 'required' },
        },
        rules: conditions,
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
        escalationTargets: [{ user: cast.user('angela') }],
      },
      {
        key: 'finance_approval',
        targets: [{ user: cast.user('robert') }],
        sections: [
          ...read,
          shownSection(review),
          {
            key: 'finance',
            fields: [
              must('checkbox', 'budget_verified', 'Budget availability verified'),
              signature(
                'finance_signature',
                'Signature of the Director of Finance',
                'I approve this commitment of University funds.'
              ),
            ],
          },
        ],
        editable: ['budget_verified', 'finance_signature'],
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        skipWhen: upTo('total', FINANCE_LIMIT),
        rules: conditions,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'executive_approval',
        targets: [{ user: cast.user('catherine') }],
        sections: [
          ...read,
          shownSection(review),
          {
            key: 'executive',
            fields: [
              signature(
                'executive_signature',
                'Signature of the Vice President',
                'I authorize this purchase on behalf of the University.'
              ),
            ],
          },
        ],
        editable: ['executive_signature'],
        outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'],
        transitions: DECISION,
        skipWhen: upTo('total', EXECUTIVE_LIMIT),
        rules: conditions,
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 7 * DAY,
      },
      {
        key: 'purchase_order',
        targets: [{ team: cast.team('procurement') }],
        sections: [
          ...read,
          shownSection(review),
          {
            key: 'order',
            fields: [
              must('text', 'po_number', 'Purchase order number'),
              must('date', 'expected_delivery', 'Expected delivery date'),
            ],
          },
        ],
        editable: ['po_number', 'expected_delivery'],
        outcomes: ['issue', 'send_back'],
        calls: [
          {
            operation: 'accounting.book-purchase',
            outcomes: ['issue'],
            params: {
              number: { var: 'context.number' },
              link: { var: 'context.link' },
              vendor: { var: 'vendor_name' },
              total: { var: 'total' },
              cost_center: { var: 'cost_center' },
              po_number: { var: 'po_number' },
            },
          },
        ],
        rules: conditions,
        takeover: 'always',
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 4 * DAY,
      },
    ],
  }),
}
