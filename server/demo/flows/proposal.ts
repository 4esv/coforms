// Issue #295, DE-4, AS-7: an exhibit proposal ends with a committee.

import type { Section } from '../../../engine/definition.js'
import { DAY, type DemoFlow, keysOf, REJECTION, shownSection } from './parts.js'

/**
 * Whether the committee step needs every member (AS-7, #293). While it is
 * false the first member who takes the task decides for the committee, and
 * writes the reason in a field. Set it to true when the engine in the base
 * reads `completion`: each member then decides with a comment, and the history
 * and the form follow.
 */
export const COMMITTEE_NEEDS_EVERYONE: boolean = true

const idea: Section = {
  key: 'idea',
  fields: [
    { key: 'title', control: 'text', label: 'Working title', required: true },
    {
      key: 'gallery',
      control: 'select',
      label: 'Gallery',
      options: ['Earth hall', 'Machines hall', 'Water lab', 'Temporary gallery', 'Courtyard'],
      required: true,
    },
    {
      key: 'summary',
      control: 'long-text',
      label: 'Describe it in three sentences',
      required: true,
    },
    {
      key: 'audience',
      control: 'multi-select',
      label: 'Who is it for?',
      options: ['Under fives', 'Primary schools', 'Secondary schools', 'Families', 'Adults'],
      required: true,
    },
    { key: 'opens_on', control: 'date', label: 'Opening date you have in mind' },
  ],
}

const practical: Section = {
  key: 'practical',
  fields: [
    {
      key: 'floor_area',
      control: 'number',
      label: 'Floor area in square metres',
      required: true,
    },
    {
      key: 'hands_on',
      control: 'yes-no',
      label: 'Will visitors touch or operate anything?',
      required: true,
    },
    {
      key: 'hazards',
      control: 'long-text',
      label: 'What could hurt someone? (if visitors touch or operate it)',
    },
    { key: 'sketch', control: 'file', label: 'Sketch or floor plan' },
    { key: 'partner_email', control: 'email', label: 'Partner contact (if there is a partner)' },
  ],
}

const handsOff = { '==': [{ var: 'hands_on' }, 'no'] }

/** Where one member writes the reason for all. A decision of its own carries a comment instead. */
const reason: Section = {
  key: 'decision',
  fields: [
    {
      key: 'decision_note',
      control: 'long-text',
      label: 'Reason for the record',
      required: true,
    },
  ],
}

/** The proposal as every reviewer reads it. */
const read = [shownSection(idea), shownSection(practical)]
const hideHazards = { when: handsOff, effect: 'hide', targets: ['hazards'] } as const

export const proposal: DemoFlow = {
  key: 'exhibit-proposal',
  title: 'Exhibit proposal',
  owner: 'marcus',
  definition: (cast) => ({
    schemaVersion: 2,
    title: '{title}',
    finalStep: 'committee',
    steps: [
      {
        key: 'proposal',
        targets: [{ starter: 'starter' }],
        sections: [idea, practical],
        editable: keysOf(idea, practical),
        rules: [
          hideHazards,
          {
            when: { '==': [{ var: 'hands_on' }, 'yes'] },
            effect: 'require',
            targets: ['hazards'],
          },
        ],
      },
      {
        key: 'curator',
        targets: [{ user: cast.user('marcus') }],
        sections: [
          ...read,
          {
            key: 'review',
            fields: [
              {
                key: 'plan_fit',
                control: 'radio',
                label: 'Fit with the five-year plan',
                options: ['Strong', 'Reasonable', 'Weak'],
              },
              { key: 'curator_note', control: 'long-text', label: 'Note for the committee' },
            ],
          },
        ],
        editable: ['plan_fit', 'curator_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [hideHazards],
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 7 * DAY,
      },
      {
        key: 'safety',
        targets: [{ team: cast.team('facilities') }],
        sections: [
          ...read,
          {
            key: 'controls',
            fields: [
              {
                key: 'safety_controls',
                control: 'long-text',
                label: 'What must be in place before it opens?',
                required: true,
              },
              {
                key: 'safety_signature',
                control: 'signature',
                label: 'Signature of the safety check',
                statement: 'It is safe for visitors with these measures in place',
                required: true,
              },
            ],
          },
        ],
        editable: ['safety_controls', 'safety_signature'],
        outcomes: ['approve', 'send_back'],
        skipWhen: handsOff,
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'costing',
        targets: [{ team: cast.team('finance') }],
        sections: [
          ...read,
          {
            key: 'money',
            fields: [
              { key: 'build_cost', control: 'money', label: 'Cost to build', required: true },
              { key: 'yearly_cost', control: 'money', label: 'Running cost for a year' },
              {
                key: 'fund',
                control: 'select',
                label: 'Fund',
                options: ['Exhibition fund', 'Donor restricted fund', 'Not funded yet'],
                required: true,
              },
            ],
          },
        ],
        editable: ['build_cost', 'yearly_cost', 'fund'],
        outcomes: ['approve', 'send_back'],
        rules: [hideHazards],
        takeover: 'after-idle',
        idleMinutes: 240,
        reminderMinutes: 2 * DAY,
        deadlineMinutes: 5 * DAY,
      },
      {
        key: 'committee',
        targets: [{ group: cast.group('committee') }],
        sections: [
          ...read,
          {
            key: 'assessment',
            fields: [
              { key: 'plan_fit', control: 'text', label: 'Fit with the five-year plan' },
              { key: 'curator_note', control: 'long-text', label: 'Note from the curator' },
              { key: 'build_cost', control: 'money', label: 'Cost to build' },
              { key: 'yearly_cost', control: 'money', label: 'Running cost for a year' },
              { key: 'fund', control: 'text', label: 'Fund' },
            ],
          },
          ...(COMMITTEE_NEEDS_EVERYONE ? [] : [reason]),
        ],
        editable: COMMITTEE_NEEDS_EVERYONE ? [] : ['decision_note'],
        outcomes: ['approve', 'reject', 'send_back'],
        transitions: REJECTION,
        rules: [hideHazards],
        // An escalation would make the director one more person who must decide.
        ...(COMMITTEE_NEEDS_EVERYONE
          ? { completion: 'all' }
          : { escalationTargets: [{ user: cast.user('ingrid') }] }),
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
    ],
  }),
}
