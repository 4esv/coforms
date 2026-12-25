// Issue #295, DE-4: what people write in the generated part of the history, as
// staff write it: short, and about the request without its name, which stands at
// the top of the page. {party}, {amount} and {person} are filled in.

import type { FlowKey } from './flows/index.js'

export type PhraseKind =
  | 'approve'
  | 'reject'
  | 'condition'
  | 'return'
  | 'recheck'
  | 'withdraw'
  | 'cancel'
  | 'reassign'
  | 'takeover'
  | 'release'
  | 'vote'

/** Words for every form, for one form, or for one step of a form; `goods` for a purchase of equipment. */
type Phrases = Partial<
  Record<FlowKey | 'any' | `${FlowKey} ${string}` | `goods ${string}`, readonly string[]>
>

export const PHRASES: Readonly<Record<PhraseKind, Phrases>> = {
  approve: {
    any: [
      'Approved.',
      'Approved, thank you.',
      'OK from my side.',
      'No concerns.',
      'Looks good.',
      'Fine with me.',
    ],
    'purchase department_approval': [
      'We talked about this last week. Go ahead.',
      'Needed, and we have the money for it.',
      'This was in our plan for the year.',
      'I checked the cost center, it is the right one.',
      'About time. Approved.',
    ],
    'goods department_approval': [
      'Please ask them for a delivery date before the order goes out.',
      'Approved. Let the front office know when it arrives.',
      'Approved. Please keep the packing slip for the file.',
    ],
    'goods procurement_review': [
      '{party} confirmed the lead time by phone.',
      'Freight is a line of its own now, the total is the same.',
    ],
    'purchase procurement_review': [
      'Quote matches the lines.',
      'Prices checked against the last order.',
      'Commodity code added. Nothing else missing.',
      'Checked the quote and the vendor record.',
      'Quote is valid until the end of next month.',
      'All in order. The PO can follow.',
    ],
    'purchase finance_approval': [
      'Funds are there.',
      'Budget checked, {amount} is covered.',
      'Balance is enough after this one.',
      'Encumbered today.',
      'Checked with the budget office. OK.',
    ],
    'purchase executive_approval': ['Approved. Please keep me posted on delivery.'],
    'travel manager_approval': [
      'Have a good trip.',
      'Work is covered while you are away, so go ahead.',
      'Please book early, fares go up.',
      'Good one to attend. Approved.',
      'Fine. Please share your notes with the group when you are back.',
      'Approved. Put the dates in the department calendar, please.',
    ],
    'travel export_control_review': [
      'Screening is clear.',
      'Nothing to license here. Safe travels.',
    ],
    'travel cost_review': [
      'Estimate is in line with the rates.',
      'Lodging is under the limit.',
      'OK. Please keep the hotel receipt.',
      'Meals recalculated with the per diem, same total.',
    ],
    'vendor vendor_screening': [
      'Tax form and insurance checked.',
      'No match on the lists, no duplicate.',
      'Address confirmed with their office.',
      'References called, both fine.',
    ],
    'vendor security_review': [
      'Questionnaire is complete.',
      'I had two questions and they answered both on the phone.',
    ],
    'vendor procurement_approval': ['Good to have a second source for this.'],
    'access manager_approval': [
      'Needed for the job.',
      'Yes, this is part of the role now.',
      'Confirmed, please set it up before Monday if you can.',
      'Right. The former colleague had the same access.',
    ],
    'access data_owner_approval': [
      'That is the right level.',
      'OK for our data.',
      'Fine. Please no exports to personal drives.',
      'Spoke with the manager, the reason is clear.',
    ],
    'access security_review': [
      'Training is up to date.',
      'Lowest level that does the job.',
      'No conflict with the roles already held.',
      'Added to the next access review.',
    ],
    'access ciso_approval': ['OK. I want to see this one in the quarterly review.'],
    'proposal department_approval': [
      'Good luck with it.',
      'The department is behind this.',
      'Teaching load is sorted out for the first year.',
    ],
    'proposal compliance_review': ['Protocols are on file.', 'Protocol numbers checked.'],
    'proposal sponsored_programs_review': [
      'Budget adds up. Page limits are fine.',
      'Read against the call, nothing missing.',
      'Rate and forms are right. We can submit.',
    ],
    'contract department_approval': [
      'We need this in place by the start of the term.',
      'We have worked with them before, no problems.',
      'The scope is what we agreed with them.',
    ],
    'contract legal_review': [
      'They took our changes to the liability section.',
      'Redline is attached. Nothing left open.',
      'Second draft is fine.',
    ],
    'contract security_review': ['Data terms are the standard ones.'],
    'contract director_signature': ['Signed. Please send me the countersigned copy.'],
    'position manager_approval': [
      'We cannot do without this one.',
      'The work is already there, we just need the person.',
      'I support this.',
    ],
    'position classification': [
      'Grade matches the duties.',
      'Compared with two similar jobs, the range is right.',
      'Title and grade are fine.',
    ],
    'exception manager_approval': ['No way around it for now.', 'Agreed, for the time stated.'],
    'facilities cost_approval': [
      'We will pay for it.',
      'Estimate is fine.',
      'OK, but please not during exam week.',
    ],
  },
  reject: {
    'purchase specialist_review information_security': [
      'It needs an operating system that gets no more updates. Please ask for the current model.',
    ],
    'purchase specialist_review sponsored_programs': [
      'The sponsor does not pay for this in the last three months of an award.',
    ],
    'purchase specialist_review installation': [
      'The floor in that room cannot carry it, and there is no other room this year.',
    ],
    any: ['Not this year, sorry. Please try again when the new budget is out.'],
    'purchase department_approval': [
      'Sorry, we cannot spend {amount} on this before July.',
      'Not now. Let us talk about it at the next staff meeting.',
    ],
    'goods department_approval': [
      'We ordered the same thing in the fall. Please check the storeroom first.',
      'I would rather repair what we have. Please get a price for that.',
    ],
    'goods procurement_review': [
      'Surplus has these. Call Central Receiving, they will hold them for a week.',
    ],
    'purchase procurement_review': [
      'We have a contract for this category. Please order through the catalog.',
      'There is already an open order for the same items.',
      'Please put this together with the other order of your department and send one request.',
    ],
    'purchase finance_approval': [
      'The cost center has less than {amount} left.',
      'This cannot go on that fund. Please talk to me before you submit it again.',
    ],
    'travel manager_approval': [
      'We need you here that week, sorry.',
      'Two of us are going already. One of them can bring back the material.',
      'We have used up the travel money for this year.',
      'They stream the sessions. Please join online this time.',
    ],
    'travel cost_review': [
      'There is not enough left in the travel budget for this.',
      'The trip was booked before it was approved, so we cannot pay for it here.',
      'You have used your yearly amount already.',
    ],
    'vendor vendor_screening': [
      'We have them already, under the name of the parent company.',
      'We asked twice for the tax form and got no answer.',
    ],
    'vendor procurement_approval': ['We have a contract vendor for this. Please use them.'],
    'access manager_approval': ['Please ask the front office for the report instead.'],
    'access data_owner_approval': [
      'We can send you these numbers every month. No account needed.',
      'This would open payroll data as well. I cannot allow that.',
    ],
    'access security_review': [
      'This level is far more than the task needs. Please ask for read access.',
      'There is a shared report with the same data.',
    ],
    'facilities assignment': [
      'This room is part of the renovation next month.',
      'Still under warranty. The contractor has to fix it, I called them.',
    ],
    'facilities cost_approval': ['Too expensive for what it is. Let us wait.'],
    'contract department_approval': ['We agreed not to renew this one.'],
    'proposal department_approval': [
      'The deadline is too close to do this well. Let us aim for the next round.',
    ],
    'proposal sponsored_programs_review': [
      'This came in after the internal deadline, sorry.',
      'Only one proposal per university is allowed, and another group was chosen.',
    ],
    'position manager_approval': ['No line for this in the plan this year.'],
    'position classification': ['The duties overlap with a job that we are filling right now.'],
    'exception manager_approval': ['We do not need an exception for this. Come and see me.'],
    exception: ['There is an approved way to do this. I will send you the link.'],
  },
  condition: {
    any: ['Approved for six months. Then we look at it again.'],
    'purchase finance_approval': [
      'Approved, but not over {amount}. Any extra needs a new request.',
      'Approved for this year only. Next year is a new request.',
    ],
    'goods finance_approval': [
      'Approved. We pay after delivery, not before.',
      'Approved if the old equipment goes to surplus.',
      'Approved. Maintenance has to come out of your operating budget.',
      'Approved. The price has to hold until delivery, please put it in the order.',
    ],
    'vendor security_review': [
      'Approved for one year. We need a new audit report before we renew.',
      'Approved. They have to delete our data within 30 days after the contract ends.',
    ],
    'access security_review': [
      'Approved for six months, then it comes up for review.',
      'Read access now. The rest after the training.',
      'Approved. Exports stay on university storage.',
      'Approved until the project ends. Tell us if it runs longer.',
    ],
    'contract legal_review': [
      'Approved if they accept our liability clause.',
      'Approved. They must name their subprocessors before we sign.',
      'Approved with the 90 day notice period in writing.',
    ],
    exception: [
      'Approved. Send me a short update every 30 days.',
      'Approved until the end date, no extension.',
    ],
  },
  /** Back to the person who asked. */
  return: {
    any: ['One document is missing. Please add it and send it back.'],
    purchase: [
      'The quote has expired. Can you get a new one?',
      'Freight is not in the quote. Please ask them and correct the total.',
      'Can you attach the full quote? Only the first page is here.',
      'The quantity on the quote is different from yours.',
      'The quote is made out to a different department. Please get a corrected one.',
      'I cannot read the scan. Please attach the PDF they sent you.',
    ],
    travel: [
      'Please attach the program or the invitation.',
      'The itinerary has two personal days in it. Please take them out.',
      'Return flight is missing in the itinerary.',
      'Dates here and in the itinerary do not match.',
      'Please attach the hotel price as well.',
      'The itinerary is for last year.',
    ],
    vendor: [
      'The tax form is not signed.',
      'The name on the tax form is different. Which one is right?',
      'Page two of the tax form is missing.',
      'That is an old version of the tax form. Please ask them for the current one.',
    ],
    access: [
      'Which records exactly? Please add a sentence.',
      'Please say what the access is for. "Reporting" is not enough.',
      'Is the whole system needed, or only your department? Please add it to the reason.',
      'Please explain why the shared report does not work for you.',
    ],
    position: [
      'The description still has the old title in it.',
      'Please add the supervisor and the working hours to the description.',
    ],
    proposal: [
      "The budget uses last year's rate. Please update it.",
      'Summer salary is missing in the budget.',
      'The budget is for four years, the form says three.',
    ],
    contract: [
      'Please send a Word file. This is a scan.',
      'The draft has no annexes. Can you ask for them?',
      'This is the draft from last year.',
    ],
    disclosure: [
      'How many days a year is this? Please add it.',
      'Please say if you work on this during office hours.',
    ],
    facilities: [
      'Can you add a photo? It helps us send the right person.',
      'Which side of the room? A photo would do.',
      'Please add a floor plan or a photo.',
    ],
    exception: [
      'Who checks this while the exception runs? Please add a name.',
      'How often do you check it? Please add that.',
    ],
  },
  /** Back to an earlier approval, not to the person who asked. */
  recheck: {
    any: ['Something does not fit here. Please have another look at your step.'],
    purchase: ['The commodity code is for furniture. Can you check it?'],
    contract: ['Page 7 still has the old notice period. Can you check it once more?'],
    vendor: ['The bank says that the account belongs to someone else. Please check again.'],
    access: ['This role was retired last month. Which one should I set up?'],
    travel: ['Should this really go on your cost center? Please check with the project.'],
    position: ['These duties are one grade higher than the title. Which one do you want?'],
    proposal: ['The sponsor wants a cost share. Does the department cover it?'],
    facilities: ['The room was locked and nobody was there. Can you set a new date?'],
  },
  withdraw: {
    any: [
      'No longer needed.',
      'Sent twice by mistake. The other one is still open.',
      'We will do this next year.',
      'Plans changed. I will send a new one.',
      'Solved another way, thanks.',
    ],
    travel: ['The event was moved to the fall.', 'I cannot go after all.'],
    access: [
      'The project ended, so I do not need it.',
      'A colleague has the access and will do it.',
    ],
  },
  cancel: {
    any: [
      'Cancelled after a call with the department.',
      'This is part of a larger project now.',
      'Was approved under another request this week.',
      'No answer for two weeks, so I am closing this.',
    ],
  },
  reassign: {
    any: [
      '{person} has too much on the desk this week.',
      '{person} is away until Monday.',
      '{person} helped to prepare this, so somebody else should decide.',
      'This is closer to your area.',
      'Shared out the queue a little.',
      'As agreed with {person} this morning.',
    ],
  },
  takeover: {
    any: [
      '{person} is on leave this week.',
      '{person} is at a training course until Thursday.',
      '{person} asked me to finish this.',
      '{person} is out sick and this has a deadline.',
      'I have time today. {person} knows.',
      '{person} is on the audit this week.',
    ],
  },
  release: {
    any: [
      'I am out from tomorrow.',
      'I know the person well, so somebody else should do this.',
      'Not my area. Somebody with more experience should look at it.',
      'I will not get to this before next week.',
      'Took this by mistake.',
      'I helped to prepare this, so I should not review it.',
    ],
  },
  vote: {
    'purchase specialist_review information_security': [
      'It goes on the instrument network, not on the campus one. Fine.',
      'Updates and sign-in are as we ask for. No concerns.',
      'Please change the default password when it arrives.',
      'The supplier keeps no data of ours.',
    ],
    'purchase specialist_review sponsored_programs': [
      'It is in the budget of the award.',
      'The sponsor allows this, and the award runs long enough.',
      'Equipment line has enough left.',
    ],
    'purchase specialist_review installation': [
      'Power and floor load are fine in that room.',
      'We need three days of notice for the delivery.',
      'The door is wide enough, I measured it.',
      'Needs one more outlet. We can do it before delivery.',
    ],
    any: [
      'Approved.',
      'I agree.',
      'No objections.',
      'In favor.',
      'Yes.',
      'My question from last time is answered.',
    ],
    position: [
      'Funding is confirmed for the full term.',
      'The grade is in line with similar jobs.',
      'This was on the staffing plan.',
      'Range is within the budget.',
      'They have waited long enough for this.',
    ],
    contract: [
      'We pay about the same for the other two.',
      'The termination clause is fine now.',
      'Insurance limits are met.',
      'Service levels can be measured now, good.',
    ],
    disclosure: [
      'The plan covers it.',
      'Fine, as long as a second person signs the purchases.',
      'I agree with the plan. Let us look at it again next year.',
    ],
  },
}

/** A question about a request and the answer of the person who wrote it. */
export const TALKS: Partial<
  Record<FlowKey | 'any' | 'goods', readonly (readonly [question: string, answer: string])[]>
> = {
  any: [
    ['When do you need this?', 'End of the month is fine.'],
    ['Who can I ask while you are away?', 'My manager knows about it.'],
    ['Is this urgent, or can it wait until next week?', 'Next week is fine.'],
    ['Did you talk to your manager about this?', 'Yes, last week.'],
    ['Can I call you about this tomorrow?', 'Sure, any time after ten.'],
  ],
  purchase: [
    ['Is the discount already in the total?', 'Yes, it is on the quote.'],
    ['Did you get a second quote?', 'I asked two others. Neither could deliver this year.'],
    ['Could you use the catalog for this?', 'I looked. They do not have it.'],
    ['Same vendor as last time?', 'Yes, {party}. We were happy with them.'],
  ],
  goods: [
    ['Is there a date by which this must arrive?', 'Two weeks before the term would be good.'],
    ['Can they deliver in two parts?', 'Yes, they said that is no problem.'],
    ['Does this include delivery?', 'It does, see page two of the quote.'],
    ['What happens with the old one?', 'It goes to surplus.'],
    ['Is there a warranty?', 'Two years, parts and labor.'],
    ['Where should they deliver it?', 'To the address on the form. Somebody is there until four.'],
  ],
  travel: [
    ['Is that the best price for the hotel?', 'Yes, it is good until the end of the month.'],
    ['Does anybody else pay a part of this?', 'No, it is all on us.'],
    ['Could you take the train?', 'I checked, it takes too long.'],
    ['Who covers for you while you are gone?', 'It is all arranged with the office.'],
    ['Are you driving or flying?', 'Flying. Parking there costs more than the fare.'],
    ['Is breakfast included?', 'Yes, so I left it out of the meals.'],
  ],
  facilities: [
    ['Can we work there during office hours?', 'After four is better.'],
    ['Is the room free on Thursday morning?', 'Yes, all week.'],
    ['Do we need a key?', 'The front desk has one.'],
    ['Anything we should know before we come?', 'No, just knock.'],
  ],
  access: [
    ['Do you need to change data, or only to look at it?', 'The level in the form is enough.'],
    ['Did you do the security training?', 'Yes, in the summer.'],
    ['How long do you need this?', 'As it says in the form. I will tell you if it ends earlier.'],
    ['Who had this access before?', 'Nobody, it is a new task.'],
    ['Will you export anything?', 'Only totals, no names.'],
  ],
  vendor: [
    ['Are they on the cooperative contract?', 'No, I checked the list.'],
    ['Do they take a purchase order?', 'Yes, they prefer it.'],
    ['Who else uses them?', 'Another department did last year, on a card.'],
    ['Is the first invoice here already?', 'Not yet. It should come next month.'],
  ],
  contract: [
    ['Have they seen our standard terms?', 'Yes, I sent them with the first draft.'],
    ['Who signs on their side?', 'Their director. I have the name.'],
    ['Does the work start before we sign?', 'No, they know that they have to wait.'],
    ['Is there a deadline?', 'They would like an answer by the end of the month.'],
  ],
  position: [
    ['Can this be done remotely?', 'Two days a week, yes.'],
    ['Do you have someone in mind?', 'No, we want an open search.'],
    ['Could the start date move by a month?', 'If it has to, yes.'],
  ],
  proposal: [
    ['Is the budget final?', 'Yes. Only the text can still change.'],
    ['When does the portal close?', 'At five in the afternoon, their time.'],
    ['Do the partners have to sign too?', 'No, letters are enough.'],
  ],
  exception: [
    ['Is there a date for the replacement?', 'Not yet. We ask again every month.'],
    ['Does anyone outside the department use it?', 'No, only us.'],
  ],
}
