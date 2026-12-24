// Issue #295, DE-4, AS-1: a person asks for leave, a colleague agrees to cover
// when the shifts need it, and the manager decides.

import type { Section } from '../../../engine/definition.js'
import { DAY, type DemoFlow, keysOf, REJECTION, shownSection } from './parts.js'

const dates: Section = {
  key: 'dates',
  fields: [
    {
      key: 'kind',
      control: 'select',
      label: 'Kind of leave',
      options: ['Annual leave', 'Time off in lieu', 'Study leave', 'Family leave', 'Unpaid leave'],
      required: true,
    },
    { key: 'first_day', control: 'date', label: 'First day off', required: true },
    { key: 'last_day', control: 'date', label: 'Last day off', required: true },
    { key: 'days', control: 'number', label: 'Working days off', required: true },
  ],
}

const cover: Section = {
  key: 'cover',
  fields: [
    {
      key: 'needs_cover',
      control: 'yes-no',
      label: 'Do your shifts need cover?',
      required: true,
    },
    { key: 'colleague', control: 'user', label: 'Who has agreed to cover? (if you need cover)' },
    { key: 'handover', control: 'long-text', label: 'What should they know?' },
  ],
}

const noCover = { '==': [{ var: 'needs_cover' }, 'no'] }

export const leave: DemoFlow = {
  key: 'leave-request',
  title: 'Leave request',
  owner: 'dilys',
  definition: () => ({
    schemaVersion: 2,
    title: '{kind}, {first_day} to {last_day}',
    undoHours: 72,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        sections: [dates, cover],
        editable: keysOf(dates, cover),
        rules: [
          { when: noCover, effect: 'hide', targets: ['colleague', 'handover'] },
          {
            when: { '==': [{ var: 'needs_cover' }, 'yes'] },
            effect: 'require',
            targets: ['colleague'],
          },
        ],
      },
      {
        key: 'cover',
        targets: [{ field: 'colleague' }],
        sections: [
          shownSection(dates),
          shownSection(cover),
          {
            key: 'answer',
            fields: [
              {
                key: 'rota_checked',
                control: 'checkbox',
                label: 'I looked at the rota and I can take these days',
                required: true,
              },
            ],
          },
        ],
        editable: ['rota_checked'],
        outcomes: ['agree', 'send_back'],
        skipWhen: noCover,
        reminderMinutes: DAY,
        deadlineMinutes: 3 * DAY,
      },
      {
        key: 'manager',
        targets: [{ 'manager-of': 'starter' }],
        sections: [
          shownSection(dates),
          shownSection(cover),
          {
            key: 'decision',
            fields: [
              { key: 'balance_checked', control: 'checkbox', label: 'Leave balance checked' },
              { key: 'manager_note', control: 'text', label: 'Note for the record' },
            ],
          },
        ],
        editable: ['balance_checked', 'manager_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [{ when: noCover, effect: 'hide', targets: ['section:cover'] }],
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 4 * DAY,
      },
    ],
  }),
}
