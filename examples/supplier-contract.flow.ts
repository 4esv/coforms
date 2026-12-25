// Legal, finance and IT read the same contract at the same time (WF-6). A part
// applies only when the contract concerns it, and the step waits for those.
import { defineFlow } from 'coforms'

/** Up to this cost per year, finance does not read the contract. */
const FINANCE_LIMIT = 5000

export default defineFlow({
  title: 'Contract with {supplier}',
  fields: {
    supplier: { control: 'text', label: 'Supplier', required: true },
    yearly: { control: 'money', label: 'Cost per year', currency: 'USD', required: true },
    budget: { control: 'text', label: 'Budget code', required: true },
    data: { control: 'yes-no', label: 'The supplier gets our data', required: true },
    draft: { control: 'text', label: 'Link to the draft', required: true },
  },
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: ['supplier', 'yearly', 'budget', 'data', 'draft'],
    },
    {
      key: 'reviews',
      label: 'Reviews',
      fields: ['supplier', 'yearly', 'budget', 'data', 'draft'],
      outcomes: ['approve', 'reject', 'send_back'],
      transitions: { reject: { end: 'rejected', comment: 'required' } },
      parts: [
        { key: 'legal', label: 'Legal', targets: [{ team: 'legal' }] },
        {
          key: 'finance',
          label: 'Finance',
          targets: [{ team: 'finance' }],
          completion: { count: 2 },
          skipWhen: { '<=': [{ var: 'yearly' }, FINANCE_LIMIT] },
          fields: ['supplier', 'yearly', 'budget'],
        },
        {
          key: 'it',
          label: 'IT',
          targets: [{ team: 'it' }],
          skipWhen: { '==': [{ var: 'data' }, 'no'] },
          deadlineMinutes: 5 * 24 * 60,
        },
      ],
      reminderMinutes: 2 * 24 * 60,
      deadlineMinutes: 7 * 24 * 60,
    },
    {
      key: 'signature',
      targets: [{ 'manager-of': 'starter' }],
      fields: ['supplier', 'yearly', 'budget', 'data', 'draft'],
      outcomes: ['approve', 'send_back'],
    },
  ],
})
