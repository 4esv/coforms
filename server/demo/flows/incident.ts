// Issue #295, DE-4, SE-3, SE-4: an incident has a short deadline that escalates
// to the director. A serious one needs the director's sign-off.

import type { Section } from '../../../engine/definition.js'
import { DAY, type DemoFlow, keysOf, shownSection } from './parts.js'

const event: Section = {
  key: 'event',
  fields: [
    {
      key: 'emergency_note',
      control: 'static',
      label: 'If someone still needs help, call the duty manager first and write this later.',
    },
    { key: 'happened_on', control: 'date', label: 'Date', required: true },
    { key: 'happened_at', control: 'text', label: 'Time, for example 14:30', required: true },
    {
      key: 'place',
      control: 'select',
      label: 'Place',
      options: [
        'Entrance and shop',
        'Earth hall',
        'Machines hall',
        'Water lab',
        'Workshop',
        'Courtyard',
        'Cafe',
      ],
      required: true,
    },
    {
      key: 'kind',
      control: 'radio',
      label: 'What was it?',
      options: ['Injury', 'Near miss', 'Damage to an exhibit', 'Damage to the building'],
      required: true,
    },
    {
      key: 'account',
      control: 'long-text',
      label: 'What happened, in order',
      required: true,
    },
    {
      key: 'serious',
      control: 'yes-no',
      label: 'Did anyone need hospital care, or could they have?',
      required: true,
    },
    { key: 'photo', control: 'file', label: 'Photo' },
  ],
}

const injury: Section = {
  key: 'injury',
  fields: [
    {
      key: 'injured_person',
      control: 'text',
      label: 'Who was hurt? (visitor, staff or contractor, no names of children)',
    },
    {
      key: 'treatment',
      control: 'radio',
      label: 'Treatment',
      options: ['None needed', 'First aid here', 'Went to hospital'],
    },
  ],
}

const witness: Section = {
  key: 'witness',
  collapsed: true,
  fields: [
    { key: 'witness_name', control: 'text', label: 'Someone else who saw it' },
    { key: 'witness_phone', control: 'phone', label: 'Their phone' },
    { key: 'witness_email', control: 'email', label: 'Their email' },
  ],
}

const isInjury = { '==': [{ var: 'kind' }, 'Injury'] }
const notInjury = { '!=': [{ var: 'kind' }, 'Injury'] }
const skipInjury = { when: notInjury, effect: 'skip', targets: ['section:injury'] } as const
const read = [shownSection(event), shownSection(injury), shownSection(witness)]

export const incident: DemoFlow = {
  key: 'incident-report',
  title: 'Incident report',
  owner: 'tomasz',
  definition: (cast) => ({
    schemaVersion: 2,
    title: '{kind}, {happened_on}',
    steps: [
      {
        key: 'report',
        targets: [{ starter: 'starter' }],
        sections: [event, injury, witness],
        editable: keysOf(event, injury, witness),
        rules: [
          skipInjury,
          { when: isInjury, effect: 'require', targets: ['injured_person', 'treatment'] },
        ],
      },
      {
        key: 'investigation',
        targets: [{ team: cast.team('facilities') }],
        sections: [
          ...read,
          {
            key: 'findings',
            fields: [
              { key: 'cause', control: 'long-text', label: 'Cause', required: true },
              {
                key: 'action',
                control: 'long-text',
                label: 'What we changed, or will change',
                required: true,
              },
              { key: 'action_owner', control: 'user', label: 'Who does it' },
              { key: 'action_by', control: 'date', label: 'Done by' },
            ],
          },
        ],
        editable: ['cause', 'action', 'action_owner', 'action_by'],
        outcomes: ['close', 'send_back'],
        rules: [skipInjury, { when: notInjury, effect: 'collapse', targets: ['section:witness'] }],
        takeover: 'after-idle',
        idleMinutes: 120,
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
        escalationTargets: [{ user: cast.user('ingrid') }],
      },
      {
        key: 'director',
        targets: [{ user: cast.user('ingrid') }],
        sections: [
          ...read,
          {
            key: 'findings',
            fields: [
              { key: 'cause', control: 'long-text', label: 'Cause' },
              { key: 'action', control: 'long-text', label: 'What we changed, or will change' },
              { key: 'action_owner', control: 'user', label: 'Who does it' },
              { key: 'action_by', control: 'date', label: 'Done by' },
              { key: 'board_note', control: 'long-text', label: 'What the board needs to know' },
            ],
          },
        ],
        editable: ['board_note'],
        outcomes: ['sign_off', 'send_back'],
        rules: [skipInjury],
        skipWhen: { '==': [{ var: 'serious' }, 'no'] },
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
      },
    ],
  }),
}
