// DE-4, DF-1, FM-1, ADR 0032: the words that the demo university gives its
// forms: what each one is for, where it stands in the catalog, and what people
// read for the steps, the outcomes, the sections and the fields that need help.

import type { Field, FlowDefinition, FlowStep } from '../../engine/definition.js'
import { keyWords } from '../../engine/labels.js'
import type { FlowKey } from './flows/index.js'

type Words = {
  readonly category: string
  readonly description: string
  /** The first step is "Request" unless the form says otherwise. */
  readonly steps?: Readonly<Record<string, string>>
  /** A line of help between the fields that belongs to one field: it stands under that field. */
  readonly under?: Readonly<Record<string, string>>
  readonly help?: Readonly<Record<string, string>>
}

const WORDS: Readonly<Record<FlowKey, Words>> = {
  purchase: {
    category: 'Finance',
    description:
      'Buy equipment, supplies, software or a service. Finance reviews a total above 10,000, and the Vice President one above 100,000.',
    under: { vendor_help: 'vendor_status', quotation_help: 'quotations' },
    help: {
      needed_by: 'The last day on which the delivery is of use.',
      award_number: 'As the award notice shows it, for example NIR-26123.',
    },
  },
  vendor: {
    category: 'Finance',
    description: 'Set up a company or a person that the University pays for the first time.',
    help: {
      legal_name: 'As it stands on the tax form.',
      insurance_certificate: 'Needed for work on University property.',
    },
  },
  travel: {
    category: 'Finance',
    description: 'Get a trip approved before you book it, also when somebody else pays for it.',
    help: { itinerary: 'Attach the program of the event or a fare quotation.' },
  },
  position: {
    category: 'Human resources',
    description: 'Open a new position or fill one that is vacant.',
    steps: {
      dean_of_engineering: 'Dean of Engineering',
      dean_of_arts_and_sciences: 'Dean of Arts and Sciences',
    },
    help: { fte: '1 is full time, 0.5 is half time.' },
  },
  access: {
    category: 'Information technology',
    description: 'Ask for access to a system that holds University data, or change what you have.',
    steps: {
      ciso_approval: 'CISO approval',
      data_owner_approval: 'Approval of the data owner',
    },
    under: { owner_help: 'system' },
  },
  proposal: {
    category: 'Research',
    description:
      'Route a proposal through the University before it goes to the sponsor. Start at least ten workdays before the deadline.',
    steps: {
      dean_of_engineering: 'Dean of Engineering',
      dean_of_arts_and_sciences: 'Dean of Arts and Sciences',
    },
    under: { rate_help: 'indirect_rate' },
  },
  disclosure: {
    category: 'Research',
    description: 'Tell the University about an outside interest that could affect your work.',
  },
  contract: {
    category: 'Legal',
    description: 'Have an agreement reviewed and signed for the University.',
    under: { draft_help: 'draft' },
  },
  facilities: {
    category: 'Facilities',
    description: 'Report a fault or ask for work in a building.',
    steps: { confirmation: 'Your confirmation' },
  },
  exception: {
    category: 'Legal',
    description: 'Ask to depart from a University policy for a limited time.',
    under: { term_help: 'ends_on' },
  },
}

const OUTCOMES: Readonly<Record<string, string>> = {
  send_back: 'Return for changes',
  approve_with_conditions: 'Approve with conditions',
  no_conflict: 'No conflict',
  refer_to_committee: 'Refer to the committee',
  issue: 'Issue the order',
  activate: 'Activate the vendor',
  forward: 'Forward to compliance',
  accept: 'Accept the plan',
  submit: 'Submit to the sponsor',
  complete: 'Mark as complete',
  confirm: 'Confirm the work',
  reopen: 'Report it as not done',
}

/** A flow of the demo with the words that its people read. */
export function labelled(key: FlowKey, definition: FlowDefinition): FlowDefinition {
  const { category, description, steps = {}, under = {}, help = {} } = WORDS[key]
  const notes = new Map<string, string>(Object.entries(help))
  const fields = (list: readonly Field[], editable: boolean): readonly Field[] => {
    for (const { key: name, label } of list) {
      if (under[name] !== undefined && label !== undefined) notes.set(under[name], label)
    }
    return list
      .filter((field) => under[field.key] === undefined)
      .map((field) => {
        const text = editable ? notes.get(field.key) : undefined
        return text === undefined ? field : { ...field, help: text }
      })
  }
  return {
    ...definition,
    description,
    category,
    steps: definition.steps.map((step, index): FlowStep => {
      const outcomes = step.outcomes ?? []
      return {
        ...step,
        label: steps[step.key] ?? (index === 0 ? 'Request' : keyWords(step.key)),
        ...(step.fields === undefined ? {} : { fields: fields(step.fields, index === 0) }),
        ...(step.sections === undefined
          ? {}
          : {
              sections: step.sections.map((section) => ({
                ...section,
                label: keyWords(section.key),
                fields: fields(section.fields, index === 0),
              })),
            }),
        ...(outcomes.length === 0
          ? {}
          : {
              outcomeLabels: Object.fromEntries(
                outcomes.map((outcome) => [outcome, OUTCOMES[outcome] ?? keyWords(outcome)])
              ),
            }),
      }
    }),
  }
}
