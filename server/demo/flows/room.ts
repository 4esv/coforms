// Issue #295, DE-4, ADR 0014: the smallest flow. One form, done when it is sent.

import type { Section } from '../../../engine/definition.js'
import { type DemoFlow, keysOf } from './parts.js'

const booking: Section = {
  key: 'booking',
  fields: [
    {
      key: 'booking_note',
      control: 'static',
      label: 'The room is yours when you send this. Look at the door calendar first.',
    },
    {
      key: 'room',
      control: 'select',
      label: 'Room',
      options: ['Lecture theatre', 'Workshop classroom', 'Board room', 'Quiet room'],
      required: true,
    },
    { key: 'day', control: 'date', label: 'Day', required: true },
    { key: 'starts', control: 'text', label: 'From, for example 09:30', required: true },
    { key: 'ends', control: 'text', label: 'Until', required: true },
    { key: 'about', control: 'text', label: 'What is it for?', required: true },
  ],
}

const setup: Section = {
  key: 'setup',
  fields: [
    { key: 'people', control: 'number', label: 'How many people?', required: true },
    {
      key: 'layout',
      control: 'radio',
      label: 'Layout',
      options: ['Rows', 'One table', 'Groups of six', 'Leave it as it is'],
      required: true,
    },
    {
      key: 'extras',
      control: 'multi-select',
      label: 'Set out for you',
      options: ['Projector', 'Hearing loop', 'Whiteboard', 'Step-free seating at the front'],
    },
    { key: 'drinks', control: 'checkbox', label: 'Tea, coffee and water' },
  ],
}

export const room: DemoFlow = {
  key: 'room-booking',
  title: 'Room booking',
  owner: 'dilys',
  definition: () => ({
    schemaVersion: 2,
    title: '{about}, {day}',
    steps: [
      {
        key: 'booking',
        targets: [{ starter: 'starter' }],
        sections: [booking, setup],
        editable: keysOf(booking, setup),
      },
    ],
  }),
}
