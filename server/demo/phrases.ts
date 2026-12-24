// Issue #295, DE-4: what people write in the generated part of the history.
// {subject}, {party}, {amount}, {department} and {person} are filled in, and
// generate.ts never writes the same sentence twice.

import type { FlowKey } from './flows/index.js'

export type PhraseKind =
  | 'approve'
  | 'reject'
  | 'condition'
  | 'return'
  | 'withdraw'
  | 'cancel'
  | 'reassign'
  | 'takeover'
  | 'release'
  | 'vote'

type Phrases = Partial<Record<FlowKey | 'any', readonly string[]>>

export const PHRASES: Readonly<Record<PhraseKind, Phrases>> = {
  approve: {
    any: [
      'Approved. {subject}: the request is complete.',
      'Reviewed and approved for {department}: {subject}.',
      '{subject} is within the plan for this fiscal year.',
      'No objections to {subject}.',
      'Approved as submitted: {subject}.',
    ],
    purchase: [
      'The quotation from {party} matches the total of {amount}.',
      '{amount} is within the remaining budget of {department}.',
      'Pricing from {party} was compared with the last order and is unchanged.',
      'Approved. Please send {party} the cost center with the order.',
      'Budget line confirmed for {amount}.',
      'The {party} contract covers these items. Approved.',
      'Approved for {department}. The need for {subject} was discussed at the budget review.',
      'Funds for {amount} are reserved.',
    ],
    travel: [
      'Approved. The estimate of {amount} follows the per diem rates for {party}.',
      'Travel to {party} is in the department plan.',
      '{amount} is available in the travel budget.',
      'Approved. Book the fare to {party} at least two weeks ahead.',
      'The trip to {party} supports the goals of {department}.',
    ],
    vendor: [
      '{party} passed the screening. Approved.',
      'The references of {party} were checked by {department}.',
      'The expected spend of {amount} justifies a separate vendor record.',
    ],
    access: [
      'The role is appropriate for the duties described: {subject}.',
      'Confirmed with {department}. Access to the {party} is needed for this work.',
      'Approved for {subject}. The access will be part of the next review.',
    ],
    proposal: [
      'The budget of {amount} agrees with the guidelines of {party}.',
      '{department} supports the proposal and the effort of the investigators for {party}.',
      'Reviewed for {party}. Page limits and forms are in order.',
    ],
    contract: [
      'The business terms with {party} are acceptable to {department}.',
      'The reviewed draft with {party} addresses our comments.',
    ],
    position: [
      'The {subject} position is in the staffing plan of {department}.',
      'Salary range confirmed for {subject}, up to {amount}.',
    ],
    facilities: ['The estimate of {amount} is acceptable for {subject}.'],
  },
  reject: {
    any: [
      'Rejected. {subject} does not meet the policy, and the form gives no reason for an exception.',
      '{department} has no budget for {subject} in this fiscal year. Submit it again after the budget is set.',
      'Rejected. A second request covers the same need as {subject}.',
    ],
    purchase: [
      'Rejected. {party} is not the contract vendor for this category and no comparison is attached.',
      'The commitment of {amount} exceeds the balance of the cost center. Discuss the timing with your chair.',
      'Rejected. The items for {subject} are available from surplus. Contact Central Receiving.',
      'Rejected. The purchase from {party} duplicates an open order of the same department.',
      '{subject} can wait until the consortium price is available next quarter.',
    ],
    travel: [
      'Rejected. The same sessions as in {party} are available online at no cost.',
      '{department} has already approved two travellers for this event: {subject}.',
      'The travel budget cannot cover {amount} before the new fiscal year.',
      'Rejected. The dates in {party} conflict with the final examinations.',
    ],
    vendor: [
      'Rejected. {party} duplicates a vendor that is already active under its parent company.',
      'Rejected. The tax identification of {party} could not be confirmed after two requests.',
    ],
    access: [
      'Rejected. The data in {subject} can be delivered as a monthly report without direct access.',
      'Rejected. The {party} role for {subject} includes payroll data that the duties do not require.',
    ],
    facilities: [
      'Rejected. {subject} is part of the renovation that starts next month.',
      'Rejected. The work in {party} belongs to the building contractor under warranty.',
    ],
    proposal: [
      'Rejected. The proposal reached the office after the internal deadline for {party}.',
    ],
    position: ['Rejected. The position control plan has no line for {subject} this year.'],
    exception: ['Rejected. An approved alternative exists for {subject}.'],
  },
  condition: {
    any: [
      'Approved on condition that {department} reviews {subject} after six months.',
      'Approved with one condition: a written summary of {subject} by the end of the quarter.',
    ],
    purchase: [
      'Approved on condition that payment to {party} follows acceptance of the delivery.',
      'Approved up to {amount}. Any increase needs a new approval.',
      'Approved. {party} must hold the quoted price through delivery, and the order must say so.',
      'Approved on condition that the old equipment is returned to surplus: {subject}.',
      'Approved for {department}, provided that maintenance costs stay in the operating budget.',
    ],
    vendor: [
      'Approved on condition that {party} deletes University data within 30 days of the end of the contract.',
      'Approved for one year. {party} must provide a current audit report before renewal.',
    ],
    access: [
      'Approved for six months. {subject} is reviewed again after that.',
      'Approved with read access first. The higher level for {subject} follows after training.',
      'Approved on condition that exports from the {party} stay on University storage: {subject}.',
    ],
    contract: [
      'Approved on condition that {party} accepts the University liability clause.',
      'Approved, provided that {party} names its subprocessors in an annex.',
    ],
    exception: ['Approved with a review of {subject} every 30 days.'],
  },
  return: {
    any: [
      'Please complete the missing document for {subject} and submit it again.',
      'The department on the form for {subject} does not match the cost center. Please check both.',
    ],
    purchase: [
      'The quotation from {party} has expired. Please attach a current one.',
      'The total of {amount} does not include freight. Please confirm with {party} and correct the lines.',
      'Please attach the comparison of quotations. {party} is the only one in the file.',
      'The cost center cannot be used for {subject}. Please use the project number.',
      'The quotation shows a different quantity than the lines for {subject}.',
    ],
    travel: [
      'The lodging rate in {party} exceeds the limit. Please attach the conference rate or lower it.',
      'Please attach the program of the event: {subject}.',
      'The itinerary for {party} includes two personal days. Please separate them.',
      'The registration fee for {subject} includes a membership, which is not reimbursable.',
    ],
    vendor: [
      'The tax form of {party} is not signed.',
      'The insurance certificate of {party} ends next month. Please ask for a renewal.',
      'The legal name on the tax form differs from {party}.',
    ],
    access: [
      'Please say which records are needed for {subject}. The business need is too general.',
      'The security awareness training for {subject} is not on record.',
    ],
    position: ['The duties in the description do not match the title {subject}. Please revise it.'],
    proposal: [
      'The budget for {party} uses the rate of last year. Please update the indirect costs.',
      'The effort of the investigators is missing in the budget for {party}.',
    ],
    contract: ['Please attach an editable draft. The file from {party} is a scan.'],
    disclosure: ['Please state how much time the activity with {party} takes in a quarter.'],
    facilities: [
      'Please add a photograph and the exact location in {party}.',
      'Please confirm who can open {party} for the crew.',
    ],
    exception: ['Please describe who checks the controls for {subject}, and how often.'],
  },
  withdraw: {
    any: [
      'No longer needed: {subject}.',
      '{department} postponed this to the next fiscal year: {subject}.',
      'Submitted twice. The other request for {subject} remains open.',
      'The requirements for {subject} changed. A new request follows.',
    ],
  },
  cancel: {
    any: [
      'Cancelled at the request of {department}. {subject} is part of a larger project now.',
      'Cancelled. {subject} was approved under another request this week.',
      'Cancelled after a conversation with {department}: {subject} moves to the next budget cycle.',
    ],
  },
  reassign: {
    any: [
      '{subject} is in the area of a colleague. {person} has a full queue this week.',
      'Reassigned to balance the work of the team. {person} agrees on {subject}.',
      '{person} took part in the preparation of {subject}, so another reviewer decides.',
      'Reassigned because {person} is away until Monday: {subject}.',
    ],
  },
  takeover: {
    any: [
      '{person} is on leave this week and {subject} has a deadline.',
      '{person} is at a training course. I continue the review of {subject}.',
      'Agreed with {person}: I finish {subject} so that the queue moves.',
      '{person} moved to the audit work today. {subject} cannot wait.',
    ],
  },
  release: {
    any: [
      'I am out of the office from tomorrow. {subject} goes back to the team.',
      '{party} is assigned to a colleague.',
      'I prepared an earlier version of {subject}, so a colleague should review it.',
      'Returned to the queue. {subject} needs someone with experience in this category.',
    ],
  },
  vote: {
    any: [
      'I support the approval of {subject}.',
      'The file for {subject} is complete and the reasons are clear.',
      'No concerns from my side about {subject}.',
      'Approved. The review of {subject} answers my earlier question.',
      'In favor. {department} explained the need for {subject}.',
      'I agree with the recommendation on {subject}.',
    ],
    position: [
      'The funding for {subject} is confirmed for the full term.',
      'The grade for {subject} is consistent with comparable positions.',
      '{subject} has the priority that {department} gave it in the staffing plan.',
      'In favor of {subject}. The range up to {amount} is within the budget.',
    ],
    contract: [
      'The value of {amount} was compared with two similar agreements.',
      '{party} accepted the termination clause. I approve.',
      'The insurance limits of {party} meet the requirement.',
      'Service levels with {party} are now measurable. Approved.',
    ],
    disclosure: [
      'The management plan for {party} is sufficient.',
      'I agree with the plan. Purchases from {party} need the second reviewer.',
      'Approved with the plan as proposed for {party}.',
    ],
  },
}

/** A question about a request and the answer of the person who wrote it. */
export const TALKS: Partial<
  Record<FlowKey | 'any', readonly (readonly [question: string, answer: string])[]>
> = {
  any: [
    [
      'Is there a date by which {subject} must be complete?',
      'The end of the month is sufficient for {subject}.',
    ],
    [
      'Who in {department} can answer questions on {subject} while you are away?',
      'My manager knows the details of {subject}.',
    ],
    [
      'Does {subject} replace an earlier request, or is it in addition?',
      'It is in addition. The earlier request did not cover {subject}.',
    ],
    [
      'Was {subject} discussed with the department before it was submitted?',
      'Yes, at the last staff meeting. The department supports {subject}.',
    ],
  ],
  purchase: [
    [
      'Can {party} deliver in two parts, so that the first part for {subject} arrives early?',
      'Yes. {party} confirmed two deliveries by email today: {subject}.',
    ],
    [
      'Is the education discount of {party} included in the total of {amount}?',
      'Yes, {amount} is the price after the discount.',
    ],
    [
      'Does the price of {amount} from {party} include installation?',
      'It does. The second page of the quotation from {party} lists it, and the total of {amount} is final.',
    ],
    [
      'Did you ask the contract vendor for the items in {subject} before {party}?',
      'I did. The contract vendor cannot deliver {subject} before the date required.',
    ],
    [
      'Is there a service agreement with {party} that covers {subject}?',
      'Not yet. The warranty of {party} covers the first two years: {subject}.',
    ],
  ],
  travel: [
    [
      'Is the hotel in {party} at the conference rate? The program of {subject} mentions one.',
      'Yes, the rate in {party} is confirmed until the end of the month: {subject}.',
    ],
    [
      'Does a sponsor pay part of the {amount} for {subject}?',
      'No, the full {amount} comes from the department.',
    ],
  ],
  facilities: [
    [
      'Can the crew work in {party} during office hours?',
      'After four in the afternoon is better for {party}.',
    ],
    ['Is {party} free on Thursday morning?', 'Yes, {party} is free all week.'],
  ],
  vendor: [
    [
      'Is {party} on the contract of the purchasing cooperative?',
      'No. I checked the cooperative list and {party} is not on it.',
    ],
  ],
  contract: [
    [
      'Has {party} seen our standard terms for {subject}?',
      'Yes, {party} received them with the first draft of {subject}.',
    ],
  ],
}
