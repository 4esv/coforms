import { defineFlow } from 'coforms'

export default defineFlow({
  fields: {
    from: { control: 'date', label: 'First day away', required: true },
    days: { control: 'number', label: 'Working days', required: true },
    note: { control: 'text', label: 'Anything they should know?' },
  },
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields: ['from', 'days', 'note'] },
    {
      key: 'manager',
      targets: [{ 'manager-of': 'starter' }],
      fields: ['from', 'days', 'note'],
      outcomes: ['approve', 'send_back'],
      skipWhen: { '<=': [{ var: 'days' }, 2] },
    },
    {
      key: 'office',
      targets: [{ team: 'facilities' }],
      fields: ['from', 'days'],
      outcomes: ['approve'],
    },
  ],
})
