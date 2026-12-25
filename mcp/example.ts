// AG-6, DF-1, DX-6: the form that the guide shows, with its test cases.
// mcp/guide.test.ts checks it with the engine and runs the cases, so the
// guide cannot teach something that a save refuses.

export const EXAMPLE = {
  schemaVersion: 2,
  title: 'Loan of {item}',
  description: 'Borrow equipment for a course or a project.',
  category: 'Facilities',
  steps: [
    {
      key: 'request',
      label: 'Request',
      targets: [{ starter: 'starter' }],
      sections: [
        {
          key: 'equipment',
          label: 'Equipment',
          fields: [
            { key: 'item', control: 'text', label: 'What do you need?', required: true },
            {
              key: 'value',
              control: 'money',
              label: 'Value',
              currency: 'USD',
              help: 'As the inventory says. An estimate is enough.',
              required: true,
            },
            { key: 'from', control: 'date', label: 'First day', required: true },
            { key: 'until', control: 'date', label: 'Last day', required: true },
          ],
        },
        {
          key: 'use',
          label: 'Use',
          fields: [
            {
              key: 'place',
              control: 'radio',
              label: 'Where will you use it?',
              options: ['On campus', 'Off campus'],
              required: true,
            },
            { key: 'address', control: 'text', label: 'Address off campus' },
            { key: 'purpose', control: 'long-text', label: 'What for?', required: true },
          ],
        },
      ],
      rules: [
        {
          when: { '==': [{ var: 'place' }, 'Off campus'] },
          effect: 'require',
          targets: ['address'],
        },
        { when: { '==': [{ var: 'place' }, 'On campus'] }, effect: 'hide', targets: ['address'] },
      ],
    },
    {
      key: 'manager',
      label: 'Manager approval',
      targets: [{ 'manager-of': 'starter' }],
      fields: [
        { key: 'item', control: 'text', label: 'Equipment' },
        { key: 'value', control: 'money', label: 'Value', currency: 'USD' },
        { key: 'purpose', control: 'long-text', label: 'What for?' },
      ],
      skipWhen: { '<=': [{ var: 'value' }, 500] },
      outcomes: ['approve', 'reject', 'send_back'],
      outcomeLabels: { send_back: 'Return for changes' },
      transitions: { reject: { end: 'rejected', comment: 'required' } },
      reminderMinutes: 2880,
      deadlineMinutes: 7200,
    },
    {
      key: 'handover',
      label: 'Handover',
      targets: [{ team: 'equipment-desk' }],
      fields: [
        { key: 'item', control: 'text', label: 'Equipment' },
        { key: 'from', control: 'date', label: 'First day' },
        { key: 'until', control: 'date', label: 'Last day' },
        { key: 'serial', control: 'text', label: 'Serial number', required: true },
      ],
      editable: ['serial'],
      outcomes: ['hand_over', 'send_back'],
      outcomeLabels: { hand_over: 'Hand over' },
    },
  ],
}

export const EXAMPLE_CASES = {
  people: { ana: { manager: 'ben' } },
  teams: { 'equipment-desk': ['kofi', 'mia'] },
  starter: 'ana',
  data: {
    item: 'Sound level meter',
    value: 320,
    from: '2027-03-01',
    until: '2027-03-05',
    place: 'On campus',
    purpose: 'The acoustics course measures the lecture hall.',
  },
  cases: [
    {
      name: 'a small loan goes straight to the desk',
      expect: {
        route: ['request', 'handover'],
        skipped: ['manager'],
        who: { handover: ['kofi', 'mia'] },
        at: 'handover',
      },
    },
    {
      name: 'a loan above 500 needs the manager first',
      data: { value: 2400 },
      actions: [
        { by: 'ben', outcome: 'approve' },
        { by: 'kofi', outcome: 'hand_over', data: { serial: 'SLM-0042' } },
      ],
      expect: { route: ['request', 'manager', 'handover'], done: true },
    },
    {
      name: 'a refusal ends the request and says why',
      data: { value: 2400 },
      actions: [{ by: 'ben', outcome: 'reject', comment: 'The course has two of them.' }],
      expect: { done: true },
    },
    {
      name: 'the desk cannot hand over without a serial number',
      actions: [{ by: 'mia', outcome: 'hand_over' }],
      expect: { refused: { serial: 'is required' }, at: 'handover' },
    },
    {
      name: 'off campus asks for the address',
      data: { place: 'Off campus' },
      expect: {
        fields: { request: { address: ['shown', 'required'] } },
        refused: { address: 'is required' },
      },
    },
  ],
}
