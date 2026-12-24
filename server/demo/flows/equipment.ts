// Issue #295, DE-4, AS-2, AS-3: the workshop hands equipment out and takes it
// back. A return that is late sends reminders.

import type { Section } from '../../../engine/definition.js'
import { DAY, type DemoFlow, keysOf, shownSection } from './parts.js'

const loan: Section = {
  key: 'loan',
  fields: [
    {
      key: 'items',
      control: 'multi-select',
      label: 'What do you need?',
      options: [
        'Projector and screen',
        'Portable speaker and microphone',
        'Fossil handling kit',
        'Microscopes, set of 12',
        'Folding tables, set of 6',
        'Telescope',
        'Two-way radios',
      ],
      required: true,
    },
    { key: 'collect_on', control: 'date', label: 'Collect on', required: true },
    { key: 'return_by', control: 'date', label: 'Return by', required: true },
    { key: 'used_for', control: 'text', label: 'What is it for?', required: true },
  ],
}

const place: Section = {
  key: 'place',
  fields: [
    {
      key: 'where',
      control: 'radio',
      label: 'Where will you use it?',
      options: ['In the museum', 'Off site'],
      required: true,
    },
    { key: 'site_address', control: 'text', label: 'Name of the site (if off site)' },
    { key: 'day_phone', control: 'phone', label: 'Phone on the day (if off site)' },
  ],
}

const inside = { '==': [{ var: 'where' }, 'In the museum'] }
const offSite = { '==': [{ var: 'where' }, 'Off site'] }

export const equipment: DemoFlow = {
  key: 'equipment-loan',
  title: 'Equipment loan',
  owner: 'tomasz',
  definition: (cast) => ({
    schemaVersion: 2,
    title: '{used_for}',
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: [loan, place],
        editable: keysOf(loan, place),
        rules: [
          { when: inside, effect: 'hide', targets: ['site_address', 'day_phone'] },
          { when: offSite, effect: 'require', targets: ['site_address', 'day_phone'] },
        ],
      },
      {
        key: 'issue',
        targets: [{ team: cast.team('facilities') }],
        sections: [
          shownSection(loan),
          shownSection(place),
          {
            key: 'handover',
            fields: [
              { key: 'asset_tags', control: 'text', label: 'Asset tags handed out' },
              {
                key: 'condition_out',
                control: 'radio',
                label: 'Condition when it leaves',
                options: ['Good', 'Worn but working'],
              },
            ],
          },
        ],
        editable: ['asset_tags', 'condition_out'],
        outcomes: ['issue', 'send_back'],
        rules: [{ when: inside, effect: 'hide', targets: ['site_address', 'day_phone'] }],
        takeover: 'after-idle',
        idleMinutes: 120,
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
      },
      {
        key: 'return',
        targets: [{ team: cast.team('facilities') }],
        fields: [
          ...shownSection(loan).fields,
          { key: 'asset_tags', control: 'text', label: 'Asset tags handed out' },
          { key: 'returned_on', control: 'date', label: 'Came back on', required: true },
          {
            key: 'condition_back',
            control: 'radio',
            label: 'Condition when it comes back',
            options: ['Good', 'Damaged', 'Something is missing'],
            required: true,
          },
          {
            key: 'repair_note',
            control: 'long-text',
            label: 'What is damaged or missing? (if any)',
          },
          {
            key: 'cases_wiped',
            control: 'checkbox',
            label: 'Cases wiped down and batteries on charge',
          },
          {
            key: 'received_by',
            control: 'signature',
            label: 'Received by',
            statement: 'I checked what came back, and this is its condition',
            required: true,
          },
        ],
        // The wiped cases show only for a loan that left the building.
        visible: [
          ...keysOf(loan),
          'asset_tags',
          'returned_on',
          'condition_back',
          'repair_note',
          'received_by',
        ],
        editable: ['returned_on', 'condition_back', 'repair_note', 'cases_wiped', 'received_by'],
        outcomes: ['returned'],
        rules: [{ when: offSite, effect: 'show', targets: ['cases_wiped'] }],
        takeover: 'always',
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 14 * DAY,
        escalationTargets: [{ user: cast.user('tomasz') }],
      },
    ],
  }),
}
