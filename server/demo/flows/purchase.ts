// Issue #295, DE-4, WF-1: a purchase over 250 goes to the manager and finance,
// and to the director above a second limit.

import type { Rule, Section } from '../../../engine/definition.js'
import { BUDGET_CODES, DAY, type DemoFlow, keysOf, REJECTION, shownSection } from './parts.js'

/** Up to this total, finance has the last word. */
const DIRECTOR_LIMIT = 5000

const order: Section = {
  key: 'order',
  fields: [
    { key: 'supplier', control: 'text', label: 'Supplier', required: true },
    { key: 'supplier_email', control: 'email', label: 'Email for the purchase order' },
    {
      key: 'lines',
      control: 'repeating',
      label: 'Items, one row for each: item, quantity, unit price',
      required: true,
    },
    { key: 'total', control: 'money', label: 'Total with tax and delivery', required: true },
    { key: 'needed_by', control: 'date', label: 'Needed by' },
  ],
}

const reasons: Section = {
  key: 'reasons',
  fields: [
    { key: 'why', control: 'long-text', label: 'Why do we need it?', required: true },
    {
      key: 'only_supplier',
      control: 'yes-no',
      label: 'Is this the only supplier who can provide it?',
      required: true,
    },
    {
      key: 'only_supplier_reason',
      control: 'long-text',
      label: 'Why no other supplier will do (if it is the only one)',
    },
    {
      key: 'quote_note',
      control: 'static',
      label: 'Attach one quote. Above 2,500 put three quotes in one file.',
    },
    { key: 'quotes', control: 'file', label: 'Quotes' },
  ],
}

const others = { '==': [{ var: 'only_supplier' }, 'no'] }
const read = [shownSection(order), shownSection(reasons)]
const hideReason: Rule = { when: others, effect: 'hide', targets: ['only_supplier_reason'] }
const onRequest: readonly Rule[] = [
  hideReason,
  {
    when: { '==': [{ var: 'only_supplier' }, 'yes'] },
    effect: 'require',
    targets: ['only_supplier_reason'],
  },
  { when: { '>': [{ var: 'total' }, 2500] }, effect: 'require', targets: ['quotes'] },
]

export const purchase: DemoFlow = {
  key: 'purchase-over-250',
  title: 'Purchase over 250',
  owner: 'rosalind',
  definition: (cast) => ({
    schemaVersion: 2,
    title: 'Purchase from {supplier}',
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: [order, reasons],
        editable: keysOf(order, reasons),
        rules: onRequest,
      },
      {
        key: 'manager',
        targets: [{ 'manager-of': 'starter' }],
        sections: read,
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [hideReason],
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'finance',
        targets: [{ team: cast.team('finance') }],
        sections: [
          ...read,
          {
            key: 'budget',
            fields: [
              {
                key: 'budget_code',
                control: 'select',
                label: 'Budget code',
                options: BUDGET_CODES,
              },
              { key: 'po_number', control: 'text', label: 'Purchase order number' },
              { key: 'finance_note', control: 'long-text', label: 'Note from finance' },
            ],
          },
        ],
        editable: ['budget_code', 'po_number', 'finance_note'],
        outcomes: ['approve', 'reject', 'ask_director', 'send_back'],
        calls: [
          {
            operation: 'accounting.book-purchase',
            outcomes: ['approve'],
            params: {
              number: { var: 'context.number' },
              link: { var: 'context.link' },
              supplier: { var: 'supplier' },
              total: { var: 'total' },
              budget_code: { var: 'budget_code' },
              po_number: { var: 'po_number' },
            },
          },
        ],
        // Finance can ask the director about a small purchase too.
        transitions: { ...REJECTION, ask_director: { to: 'director', comment: 'required' } },
        rules: [hideReason],
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'director',
        targets: [{ user: cast.user('ingrid') }],
        sections: [
          ...read,
          {
            key: 'decision',
            fields: [
              { key: 'finance_note', control: 'long-text', label: 'Note from finance' },
              {
                key: 'director_note',
                control: 'long-text',
                label: 'Reason or conditions',
                required: true,
              },
              {
                key: 'director_signature',
                control: 'signature',
                label: 'Signature of the director',
                statement: 'This is my decision on this purchase',
                required: true,
              },
            ],
          },
        ],
        editable: ['director_note', 'director_signature'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        skipWhen: { '<=': [{ var: 'total' }, DIRECTOR_LIMIT] },
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 7 * DAY,
      },
    ],
  }),
}
