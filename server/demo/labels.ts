// DE-4, DF-1, FM-1, ADR 0032: the words that the demo university gives its
// forms: what each one is for, where it stands in the catalog, and what people
// read for the steps, the outcomes, the sections and the fields that need help.

import {
  type Field,
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
} from '../../engine/definition.js'
import { humanize } from '../../engine/wording.js'
import type { FlowKey } from './flows/index.js'

type Words = {
  readonly category: string
  readonly description: string
  /** What a request is called in a list: what is asked, and for what. */
  readonly title: string
  /**
   * The name of every step after the request. It stands in sentences beside
   * people and forms, so it says what is done, and not who does it: at most 22
   * characters, which is what a column holds.
   */
  readonly steps: Readonly<Record<string, string>>
  /** A section whose key does not say it. */
  readonly sections?: Readonly<Record<string, string>>
  /** A line of help between the fields that belongs to one field: it stands under that field. */
  readonly under?: Readonly<Record<string, string>>
  readonly help?: Readonly<Record<string, string>>
}

const DEANS = {
  dean_of_engineering: 'Engineering approval',
  dean_of_arts_and_sciences: 'Arts & Sci. approval',
} as const

const WORDS: Readonly<Record<FlowKey, Words>> = {
  purchase: {
    category: 'Finance',
    description:
      'Buy equipment, supplies, software or a service. Above $10,000, finance and the offices it concerns review it, and the Vice President above $100,000.',
    title: 'Purchase: {title}',
    steps: {
      department_approval: 'Manager approval',
      procurement_review: 'Procurement review',
      finance_approval: 'Finance approval',
      specialist_review: 'Specialist review',
      executive_approval: 'Executive approval',
      purchase_order: 'Purchase order',
    },
    sections: { requisition: 'Request', order: 'Purchase order', executive: 'Authorization' },
    under: { vendor_help: 'vendor_status', quotation_help: 'quotations' },
    help: {
      title: 'What you buy, in a few words.',
      needed_by: 'The last day on which the delivery is of use.',
      total: 'With tax and freight.',
      cost_center: 'Or the number of the project that pays.',
      award_number: 'As the award notice shows it, for example NIR-26123.',
    },
  },
  vendor: {
    category: 'Finance',
    description: 'Set up a company or a person that the University pays for the first time.',
    title: 'New vendor: {legal_name}',
    steps: {
      vendor_screening: 'Vendor screening',
      security_review: 'Security review',
      procurement_approval: 'Procurement approval',
      vendor_record: 'Vendor record',
    },
    sections: { vendor_contact: 'Contact', record: 'Vendor record' },
    under: { bank_help: 'contact_phone' },
    help: {
      legal_name: 'As it stands on the tax form.',
      trading_name: 'Only if it differs from the legal name.',
      annual_spend: 'What the University expects to pay in a year.',
      handles_data: 'Yes when the vendor stores or processes University data.',
      insurance_certificate: 'Needed for work on University property.',
    },
  },
  travel: {
    category: 'Finance',
    description: 'Get a trip approved before you book it, also when somebody else pays for it.',
    title: 'Travel: {trip}, {destination}',
    steps: {
      manager_approval: 'Manager approval',
      export_control_review: 'Export control review',
      cost_review: 'Cost review',
    },
    under: { limit_help: 'total' },
    help: {
      region: 'International is every destination outside the United States.',
      purpose: 'The University business that you do there.',
      carries_equipment: 'Laptops with research data count.',
      cost_center: 'Or the number of the project that pays.',
      itinerary: 'The agenda of the event, or a fare quotation.',
    },
  },
  position: {
    category: 'Human resources',
    description: 'Open a new position, fill one that is vacant or extend one that ends.',
    title: '{request_type}: {position_title}',
    steps: {
      manager_approval: 'Manager approval',
      ...DEANS,
      classification: 'Classification',
      position_control: 'Position control',
    },
    help: {
      fte: '1 is full time, 0.5 is half time.',
      incumbent: 'Who held the position, and their last day.',
      end_date: 'Only for a position with a fixed term.',
      justification: 'Say also what happens when the position stays open.',
      cost_center: 'Or the number of the project that pays.',
    },
  },
  access: {
    category: 'Information technology',
    description: 'Ask for access to a system that holds University data, or change what you have.',
    title: 'Access: {summary}',
    steps: {
      manager_approval: 'Manager approval',
      data_owner_approval: 'Data owner approval',
      security_review: 'Security review',
      ciso_approval: 'CISO approval',
      provisioning: 'Provisioning',
    },
    under: { owner_help: 'data_owner' },
    help: {
      summary: 'The data or the task, in a few words.',
      access_for: 'Yourself or a colleague.',
      classification: 'The highest class of data that the access shows.',
    },
  },
  proposal: {
    category: 'Research',
    description:
      'Route a proposal through the University before it goes to the sponsor. Start at least ten workdays before the deadline.',
    title: 'Proposal: {proposal_title}',
    steps: {
      department_approval: 'Manager approval',
      ...DEANS,
      compliance_review: 'Compliance review',
      sponsored_programs_review: 'Proposal review',
      sponsor_submission: 'Sponsor submission',
    },
    under: { rate_help: 'indirect_rate' },
    help: {
      cost_share: 'Yes when the University promises money or effort of its own.',
      needs_compliance: 'Yes with human or animal subjects, hazardous materials or export control.',
    },
  },
  disclosure: {
    category: 'Research',
    description: 'Tell the University about an outside interest that could affect your work.',
    title: 'Disclosure: {subject}',
    steps: {
      manager_review: 'Manager review',
      compliance_review: 'Compliance review',
      committee_decision: 'Committee decision',
      plan_acceptance: 'Plan acceptance',
    },
    under: { policy_help: 'disclosure_type' },
    help: {
      has_interest: 'Paid work, equity, a board seat or family at an organization in your field.',
      does_business: 'Yes when the University buys from the organization or works with it.',
    },
  },
  contract: {
    category: 'Legal',
    description: 'Have an agreement reviewed and signed for the University.',
    title: 'Contract: {agreement_title}',
    steps: {
      department_approval: 'Manager approval',
      legal_review: 'Legal review',
      security_review: 'Security review',
      review_committee: 'Committee review',
      director_signature: 'Director signature',
      executive_signature: 'Executive signature',
    },
    sections: { execution: 'Signature' },
    under: { draft_help: 'draft' },
    help: {
      value: 'Over the whole term.',
      notice_days: 'How long before the renewal the University has to cancel.',
      shares_data: 'Yes when the counterparty receives University data.',
      paper: 'Whose template the draft is written on.',
      known_issues: 'Terms that you want Legal to look at first.',
      contract_manager: 'Who looks after the agreement once it is signed.',
    },
  },
  facilities: {
    category: 'Facilities',
    description: 'Report a fault or ask for work in a building.',
    title: 'Work order: {summary}',
    steps: {
      assignment: 'Assignment',
      cost_approval: 'Cost approval',
      work: 'Work completion',
      confirmation: 'Confirmation',
    },
    under: { emergency_help: 'priority' },
    help: {
      access_times: 'When the trades can work in the room.',
      chargeable: 'Yes for an improvement, no for a repair.',
    },
  },
  exception: {
    category: 'Legal',
    description: 'Ask to depart from a University policy for a limited time.',
    title: 'Exception: {summary}',
    steps: {
      manager_approval: 'Manager approval',
      security_policy_review: 'Security review',
      procurement_policy_review: 'Procurement review',
      employment_policy_review: 'Employment review',
      executive_approval: 'Executive approval',
    },
    under: { term_help: 'term' },
    help: {
      policy_section: 'For example: Purchasing policy, section 6.3.',
      reason: 'Why the policy cannot be met.',
      controls: 'What keeps the risk small in the meantime.',
    },
  },
}

const OUTCOMES: Readonly<Record<string, string>> = {
  send_back: 'Return for changes',
  approve_with_conditions: 'Approve with conditions',
  no_conflict: 'No conflict',
  refer_to_committee: 'Refer to committee',
  issue: 'Issue order',
  activate: 'Activate vendor',
  forward: 'Forward',
  accept: 'Accept plan',
  submit: 'Submit to sponsor',
  complete: 'Mark complete',
  confirm: 'Confirm',
  reopen: 'Reopen',
}

/** The answers that an email about a request may hold (SE-2, ADR 0034): what it costs and whose it is. */
const IN_EMAILS = ['total', 'value', 'annual_spend', 'direct_costs', 'department']

/** A flow of the demo with the words that its people read. */
export function labelled(key: FlowKey, definition: FlowDefinition): FlowDefinition {
  const { category, description, title, steps, sections = {}, under = {}, help = {} } = WORDS[key]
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
  const asked = new Set(definition.steps.flatMap(fieldsOf).map((field) => field.key))
  return {
    ...definition,
    title,
    emailFields: IN_EMAILS.filter((name) => asked.has(name)),
    description,
    category,
    steps: definition.steps.map((step, index): FlowStep => {
      const outcomes = step.outcomes ?? []
      return {
        ...step,
        label: steps[step.key] ?? (index === 0 ? 'Request' : humanize(step.key)),
        ...(step.fields === undefined ? {} : { fields: fields(step.fields, index === 0) }),
        ...(step.sections === undefined
          ? {}
          : {
              sections: step.sections.map((section) => ({
                ...section,
                label: sections[section.key] ?? humanize(section.key),
                fields: fields(section.fields, index === 0),
              })),
            }),
        ...(outcomes.length === 0
          ? {}
          : {
              outcomeLabels: Object.fromEntries(
                outcomes.map((outcome) => [outcome, OUTCOMES[outcome] ?? humanize(outcome)])
              ),
            }),
      }
    }),
  }
}
