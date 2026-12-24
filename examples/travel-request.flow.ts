import { defineFlow } from 'coforms'

// Up to this amount the manager's approval is enough.
const LIMIT = 400

export default defineFlow({
  fields: {
    destination: { control: 'text', label: 'City and country', required: true },
    leaves: { control: 'date', label: 'First day away', required: true },
    returns: { control: 'date', label: 'Last day away', required: true },
    total: { control: 'money', label: 'Estimated total', required: true },
    quote: { control: 'file', label: `Quote (needed above ${LIMIT})` },
    insurance: { control: 'text', label: 'Travel insurance number' },
    budget_code: {
      control: 'select',
      label: 'Budget code',
      options: ['1100 Exhibits', '2100 Schools', '4000 Office'],
      required: true,
    },
  },
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: ['destination', 'leaves', 'returns', 'total', 'quote', 'insurance'],
      rules: [
        { when: { '>': [{ var: 'total' }, LIMIT] }, effect: 'require', targets: ['quote'] },
        {
          when: {
            label: 'the trip is abroad',
            test: (data) => !/, Norway$/.test(data.destination),
          },
          effect: 'require',
          targets: ['insurance'],
        },
      ],
    },
    {
      key: 'manager',
      targets: [{ 'manager-of': 'starter' }],
      fields: ['destination', 'leaves', 'returns', 'total', 'quote', 'insurance'],
      outcomes: ['approve', 'send_back'],
      reminderMinutes: 2 * 24 * 60,
      deadlineMinutes: 5 * 24 * 60,
      escalationTargets: [{ team: 'office' }],
    },
    {
      key: 'finance',
      targets: [{ team: 'finance' }],
      skipWhen: { '<=': [{ var: 'total' }, LIMIT] },
      fields: ['destination', 'total', 'quote', 'budget_code'],
      editable: ['budget_code'],
      outcomes: ['approve', 'send_back'],
    },
  ],
})
