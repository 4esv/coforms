// Issue #295, DE-4: six weeks of the demo organization, as a script. Each story
// is one submission: who wrote it, what it says and what people did with it. A
// time is `[workdays before today, time of day]`. Every amount, place, supplier
// and address is made up. The replay (replay.ts) runs the script through the
// engine.

import type { JsonValue } from '../../engine/definition.js'
import type { FlowKey } from './flows/index.js'
import { COMMITTEE_NEEDS_EVERYONE } from './flows/proposal.js'
import type { PersonKey } from './people.js'
import { MARKS } from './signatures.js'

/** Workdays before today, and a time of day. */
export type Moment = readonly [workdays: number, clock: string]

/** What the values of a form can name: a person's id, and a date some workdays from today. */
export type Facts = {
  readonly id: (person: PersonKey) => string
  readonly date: (workdays: number) => string
}

export type Values = (facts: Facts) => Readonly<Record<string, JsonValue>>

/** One thing that one person did. Without `by`, the person who wrote the submission did it. */
export type Act = { readonly at: Moment; readonly by?: PersonKey } & (
  | { readonly do: 'edit'; readonly values: Values }
  | { readonly do: 'submit'; readonly values?: Values }
  | { readonly do: 'claim' }
  | {
      readonly do: 'complete'
      readonly outcome: string
      readonly values?: Values
      readonly comment?: string
    }
  | { readonly do: 'decide'; readonly outcome: string; readonly comment: string }
  | { readonly do: 'send back'; readonly to: string; readonly comment: string }
  | { readonly do: 'take over'; readonly reason: string }
  | { readonly do: 'release'; readonly reason: string }
  | { readonly do: 'reassign'; readonly to: PersonKey; readonly reason: string }
  | { readonly do: 'withdraw'; readonly reason: string }
  | { readonly do: 'cancel'; readonly reason: string }
  | { readonly do: 'reopen' }
  | {
      /** A comment (VT-8). An `@` and a whole name in the text is a mention. */
      readonly do: 'comment'
      readonly text: string
      readonly about?: { readonly field: string }
      /** For the people who decide: the starter does not see it. */
      readonly private?: true
      /** An answer to the last comment that began a thread. */
      readonly reply?: true
    }
  | { readonly do: 'undo'; readonly reason: string }
)

/** One submission. */
export type Story = {
  readonly name: string
  readonly flow: FlowKey
  readonly by: PersonKey
  readonly at: Moment
  readonly values: Values
  readonly acts: readonly Act[]
}

/** When the office manager set the flows up, and when the travel limit went from 250 to 400. */
export const SET_UP: Moment = [33, '09:05']
export const SECOND_VERSION: Moment = [18, '15:42']

const submit = (at: Moment, values?: Values): Act =>
  values === undefined ? { do: 'submit', at } : { do: 'submit', at, values }

const claim = (by: PersonKey, at: Moment): Act => ({ do: 'claim', by, at })

const finish = (by: PersonKey, at: Moment, outcome: string, values?: Values): Act =>
  values === undefined
    ? { do: 'complete', by, at, outcome }
    : { do: 'complete', by, at, outcome, values }

const say = (
  by: PersonKey,
  at: Moment,
  text: string,
  more: { readonly about?: string; readonly private?: true; readonly reply?: true } = {}
): Act => {
  const { about, ...rest } = more
  return { do: 'comment', by, at, text, ...rest, ...(about ? { about: { field: about } } : {}) }
}

/** Take a task and finish it `minutes` later. */
function decide(
  by: PersonKey,
  at: Moment,
  outcome: string,
  values?: Values,
  minutes = 6
): readonly Act[] {
  return [claim(by, at), finish(by, later(at, minutes), outcome, values)]
}

/** Take a task and choose an outcome that needs a reason, such as a rejection. */
function because(by: PersonKey, at: Moment, outcome: string, comment: string): readonly Act[] {
  return [claim(by, at), { do: 'complete', by, at: later(at, 14), outcome, comment }]
}

/** Take a task and send it back with a comment. */
function sendBack(by: PersonKey, at: Moment, to: string, comment: string): readonly Act[] {
  return [claim(by, at), { do: 'send back', by, at: later(at, 8), to, comment }]
}

/** The same day, some minutes later. */
function later([workdays, clock]: Moment, minutes: number): Moment {
  const [hours, minute] = clock.split(':').map(Number)
  const total = hours * 60 + minute + minutes
  const two = (value: number): string => String(value).padStart(2, '0')
  return [workdays, `${two(Math.floor(total / 60))}:${two(total % 60)}`]
}

/** What each committee member writes. Without the group setting, the first one decides for all. */
type Vote = readonly [by: PersonKey, at: Moment, outcome: string, note: string]

/** One member approves with a comment, in a committee where everyone decides. */
const vote = (by: PersonKey, at: Moment, comment: string): Act => ({
  do: 'decide',
  by,
  at,
  outcome: 'approve',
  comment,
})

function committee(...votes: readonly Vote[]): readonly Act[] {
  if (!COMMITTEE_NEEDS_EVERYONE) {
    const [by, at, outcome, note] = votes[votes.length - 1]
    return decide(by, at, outcome, () => ({ decision_note: note }), 25)
  }
  return votes.map(([by, at, outcome, comment]) => ({ do: 'decide', by, at, outcome, comment }))
}

const travel: readonly Story[] = [
  {
    name: 'conference on mineral displays',
    flow: 'travel',
    by: 'hana',
    at: [31, '09:14'],
    values: (x) => ({
      destination: 'Port Ellery',
      purpose: 'Conference',
      leaves: x.date(-20),
      returns: x.date(-18),
      benefit:
        'Two days on lighting mineral cases without fading them. I am also meeting the curator who lends us the fluorite set.',
      transport: 118,
      lodging: 264,
      total: 640,
      paid_by: 'I pay and claim it back',
      quote: 'port-ellery-conference-hotel.pdf',
    }),
    acts: [
      submit([31, '09:31']),
      ...decide('marcus', [31, '14:06'], 'approve', () => ({
        absence_cover: 'Yusuf, for the Friday object talk',
      })),
      ...decide(
        'beatriz',
        [29, '10:22'],
        'approve',
        () => ({
          budget_code: '1200 Collections care',
          approved_amount: 640,
          finance_note:
            'The hotel is the conference rate and the booking page is attached. Keep the taxi receipts, we refund up to 40 without asking.',
        }),
        14
      ),
    ],
  },
  {
    name: 'fossil afternoon at a village school',
    flow: 'travel',
    by: 'leilani',
    at: [26, '13:20'],
    values: (x) => ({
      destination: 'Lower Fennick primary school',
      purpose: 'Outreach event',
      leaves: x.date(-22),
      returns: x.date(-22),
      benefit: 'Two classes, 54 children. The school has booked the full gallery visit for spring.',
      transport: 38,
      lodging: 0,
      total: 52,
      paid_by: 'Museum card',
    }),
    acts: [
      submit([26, '13:27']),
      ...decide('priyanka', [25, '09:48'], 'approve', () => ({ absence_cover: 'Not needed' })),
    ],
  },
  {
    name: 'acrylic workshop visit',
    flow: 'travel',
    by: 'yusuf',
    at: [23, '10:41'],
    values: (x) => ({
      destination: 'Halden Cross, the acrylic workshop',
      purpose: 'Supplier or site visit',
      leaves: x.date(-15),
      returns: x.date(-14),
      benefit: 'I want to see how they bend the 12 mm sheet before we order the wave tank.',
      transport: 122,
      lodging: 160,
      total: 344,
      paid_by: 'Museum card',
      quote: 'halden-cross-train-and-inn.pdf',
    }),
    acts: [
      submit([23, '10:58']),
      ...decide('marcus', [22, '16:15'], 'approve', () => ({
        absence_cover: 'Kofi knows where the drawings are',
      })),
      ...sendBack(
        'beatriz',
        [21, '11:03'],
        'request',
        'The quote is for two travellers and a double room. Send me the page for you alone and lower the total.'
      ),
      {
        do: 'submit',
        at: [21, '14:36'],
        values: () => ({
          transport: 64,
          lodging: 118,
          total: 262,
          quote: 'halden-cross-one-person.pdf',
        }),
      },
      ...decide('marcus', [20, '09:12'], 'approve', () => ({
        absence_cover: 'Kofi knows where the drawings are',
      })),
      ...decide('beatriz', [20, '15:27'], 'approve', () => ({
        budget_code: '1100 Exhibits',
        approved_amount: 262,
        finance_note: 'Thank you, that matches now. Book the train with the museum card.',
      })),
    ],
  },
  {
    name: 'scaffold tower course',
    flow: 'travel',
    by: 'kofi',
    at: [16, '08:52'],
    values: (x) => ({
      destination: 'Merrowbank safety training centre',
      purpose: 'Training course',
      leaves: x.date(-9),
      returns: x.date(-9),
      benefit: 'My tower certificate runs out next month and I am the only one who has it.',
      transport: 14,
      lodging: 0,
      total: 310,
      paid_by: 'Museum card',
      quote: 'tower-course-fee.pdf',
    }),
    acts: [
      submit([16, '08:59']),
      ...decide('tomasz', [16, '12:40'], 'approve', () => ({
        absence_cover: 'I will be on site all day',
      })),
    ],
  },
  {
    name: 'courier for the globe',
    flow: 'travel',
    by: 'hana',
    at: [13, '15:10'],
    values: (x) => ({
      destination: 'Aldermere city museum',
      purpose: 'Courier for a loan',
      leaves: x.date(4),
      returns: x.date(6),
      benefit: 'Their contract asks for a courier in the van with the 1840s globe.',
      transport: 780,
      lodging: 390,
      total: 1450,
      paid_by: 'Museum card',
      quote: 'art-transport-quote-globe.pdf',
    }),
    acts: [
      submit([13, '15:34']),
      ...decide('marcus', [12, '10:09'], 'approve', () => ({ absence_cover: 'Marcus' })),
      ...because(
        'rosalind',
        [10, '16:48'],
        'reject',
        'Page 4 of the loan agreement says the borrower pays the courier. Ask them to book it in your name. If they refuse, come and see me before you answer.'
      ),
    ],
  },
  {
    name: 'the director has no manager',
    flow: 'travel',
    by: 'ingrid',
    at: [1, '08:26'],
    values: (x) => ({
      destination: 'Aldermere',
      purpose: 'Conference',
      leaves: x.date(14),
      returns: x.date(16),
      benefit: 'I speak about free entry on the second day. The organizers pay the fee.',
      transport: 164,
      lodging: 312,
      total: 590,
      paid_by: 'Museum card',
      quote: 'aldermere-hotel-two-nights.pdf',
    }),
    acts: [submit([1, '08:40'])],
  },
  {
    name: 'science fair table',
    flow: 'travel',
    by: 'arjun',
    at: [8, '11:17'],
    values: (x) => ({
      destination: 'Fennick valley science fair',
      purpose: 'Outreach event',
      leaves: x.date(9),
      returns: x.date(9),
      benefit: 'Our table was the busiest one last year and we ran out of leaflets by noon.',
      transport: 26,
      lodging: 0,
      total: 58,
      paid_by: 'I pay and claim it back',
    }),
    acts: [
      submit([8, '11:29']),
      say('owen', [7, '10:12'], 'Is 58 with the leaflets? We paid 90 last year.', {
        about: 'total',
      }),
      say(
        'arjun',
        [7, '12:31'],
        'Without. The print shop kept 300 from the school run, so we need none.',
        { reply: true }
      ),
      say(
        'dilys',
        [1, '09:20'],
        '@Owen Trask this has waited since last week, and the van has to be booked. Is anything still open?'
      ),
    ],
  },
  {
    name: 'how another museum moves its school groups',
    flow: 'travel',
    by: 'leilani',
    at: [7, '09:26'],
    values: (x) => ({
      destination: 'Corran Bay Museum of the Sea',
      purpose: 'Supplier or site visit',
      leaves: x.date(12),
      returns: x.date(13),
      benefit:
        'They take 2,000 children through in one week with four people. I want to stand at the door for a day and see how.',
      transport: 184,
      lodging: 236,
      total: 512,
      paid_by: 'Museum card',
      quote: 'corran-bay-train-and-room.pdf',
    }),
    acts: [
      submit([7, '09:41']),
      say(
        'priyanka',
        [6, '16:20'],
        'I read it on the bus with a school group. The answer is probably yes. I will do it when I am back at a desk.'
      ),
    ],
  },
  {
    name: 'model makers meeting',
    flow: 'travel',
    by: 'yusuf',
    at: [3, '14:02'],
    values: (x) => ({
      destination: 'Port Ellery',
      purpose: 'Conference',
      leaves: x.date(18),
      returns: x.date(20),
      benefit:
        'The model makers meet once every three years. I will bring back the notes on quiet motors for the Machines hall.',
      transport: 132,
      lodging: 288,
      total: 720,
      paid_by: 'I pay and claim it back',
      quote: 'model-makers-programme-and-hotel.pdf',
    }),
    acts: [
      submit([3, '14:19']),
      ...decide('marcus', [2, '09:33'], 'approve', () => ({
        absence_cover: 'Hana checks the wave tank twice a day',
      })),
      say(
        'beatriz',
        [1, '11:05'],
        'The hotel in this file is for three nights and the trip is two. Which one is right?',
        { about: 'quote' }
      ),
      say(
        'yusuf',
        [1, '11:48'],
        'I stay two. They only sell the meeting as three nights, and that is cheaper than two on their own.',
        { reply: true }
      ),
      say(
        'beatriz',
        [1, '12:02'],
        '@Rosalind Pike the travel code has 900 left and this takes 720 of it. Do we keep something back for the spring?',
        { private: true }
      ),
    ],
  },
  {
    name: 'glass colours at the kiln',
    flow: 'travel',
    by: 'yusuf',
    at: [28, '09:36'],
    values: (x) => ({
      destination: 'Orrin Bay glassworks',
      purpose: 'Supplier or site visit',
      leaves: x.date(-17),
      returns: x.date(-16),
      benefit:
        'The colour samples they post fade under our lamps. I will bring one of the lamps and choose there.',
      transport: 74,
      lodging: 131,
      total: 288,
      paid_by: 'Museum card',
      quote: 'orrin-bay-train-and-room.pdf',
    }),
    acts: [
      submit([28, '09:52']),
      ...decide('marcus', [28, '15:11'], 'approve', () => ({
        absence_cover: 'Hana answers the phone in the workshop',
      })),
      ...decide('beatriz', [25, '11:40'], 'approve', () => ({
        budget_code: '1100 Exhibits',
        approved_amount: 288,
        finance_note: 'Fine. Ask the glassworks for an invoice in the name of the museum.',
      })),
    ],
  },
  {
    name: 'the regional schools day',
    flow: 'travel',
    by: 'leilani',
    at: [19, '11:02'],
    values: (x) => ({
      destination: 'Stowe Hill conference hall',
      purpose: 'Conference',
      leaves: x.date(-8),
      returns: x.date(-7),
      benefit:
        'Forty teachers choose their spring visits that day. Last year eleven bookings came from it.',
      transport: 61,
      lodging: 142,
      total: 355,
      paid_by: 'Museum card',
      quote: 'schools-day-fee-and-room.pdf',
    }),
    acts: [
      submit([19, '11:20']),
      ...decide('priyanka', [18, '09:26'], 'approve', () => ({
        absence_cover: 'Owen takes the Thursday class',
      })),
      ...decide(
        'rosalind',
        [14, '14:55'],
        'approve',
        () => ({
          budget_code: '2100 Schools and learning',
          approved_amount: 355,
          finance_note: 'Approved late, sorry. It sat with us while we closed the month.',
        }),
        11
      ),
    ],
  },
  {
    name: 'a week with the bird skins',
    flow: 'travel',
    by: 'hana',
    at: [12, '08:47'],
    values: (x) => ({
      destination: 'Kestrel Fell field museum',
      purpose: 'Training course',
      leaves: x.date(2),
      returns: x.date(5),
      benefit:
        'They teach how to clean old bird skins without losing the labels. We have 300 of them in drawers.',
      transport: 96,
      lodging: 348,
      total: 905,
      paid_by: 'Museum card',
      quote: 'bird-skins-course-and-lodging.pdf',
    }),
    acts: [
      submit([12, '09:05']),
      ...decide('marcus', [11, '13:32'], 'approve', () => ({
        absence_cover: 'Yusuf has the key to the store',
      })),
      ...decide('beatriz', [8, '10:17'], 'approve', () => ({
        budget_code: '1200 Collections care',
        approved_amount: 905,
        finance_note:
          'The course fee is on the training line. Lunch is in the fee, so no day rate.',
      })),
    ],
  },
  {
    name: 'two days with the lift inspector',
    flow: 'travel',
    by: 'kofi',
    at: [9, '13:41'],
    values: (x) => ({
      destination: 'Aldermere city museum',
      purpose: 'Supplier or site visit',
      leaves: x.date(3),
      returns: x.date(4),
      benefit:
        'Their goods lift is the same model as ours and it has just been rebuilt. I can watch the inspection.',
      transport: 164,
      lodging: 178,
      total: 468,
      paid_by: 'I pay and claim it back',
      quote: 'aldermere-train-and-inn.pdf',
    }),
    acts: [
      submit([9, '13:58']),
      ...decide('tomasz', [8, '08:39'], 'approve', () => ({
        absence_cover: 'I open the workshop myself',
      })),
      ...decide('beatriz', [4, '16:04'], 'approve', () => ({
        budget_code: '3100 Building and safety',
        approved_amount: 468,
        finance_note: 'Send me the receipts together, not one by one.',
      })),
    ],
  },
  {
    name: 'half a draft about a library day',
    flow: 'travel',
    by: 'leilani',
    at: [1, '16:21'],
    values: (x) => ({
      destination: 'Stowe Hill library',
      purpose: 'Outreach event',
      leaves: x.date(12),
      returns: x.date(12),
      transport: 22,
      lodging: 0,
      total: null,
      paid_by: null,
    }),
    acts: [
      {
        do: 'edit',
        at: [1, '16:33'],
        values: () => ({
          benefit: 'They asked for the owl pellets again. Check the numbers with their librarian.',
        }),
      },
    ],
  },
]

const leave: readonly Story[] = [
  {
    name: 'a week in the hills',
    flow: 'leave',
    by: 'arjun',
    at: [30, '12:05'],
    values: (x) => ({
      kind: 'Annual leave',
      first_day: x.date(-15),
      last_day: x.date(-11),
      days: 5,
      needs_cover: 'yes',
      colleague: x.id('leilani'),
      handover: 'The float is in the second drawer. School groups ring the side bell.',
    }),
    acts: [
      submit([30, '12:11']),
      ...decide('leilani', [30, '15:50'], 'agree', () => ({ rota_checked: true })),
      ...decide('owen', [28, '09:21'], 'approve', () => ({
        balance_checked: true,
        manager_note: 'Nine days left after this',
      })),
    ],
  },
  {
    name: 'a long weekend',
    flow: 'leave',
    by: 'beatriz',
    at: [27, '10:33'],
    values: (x) => ({
      kind: 'Time off in lieu',
      first_day: x.date(-21),
      last_day: x.date(-21),
      days: 1,
      needs_cover: 'no',
    }),
    acts: [
      submit([27, '10:35']),
      ...decide('rosalind', [27, '10:58'], 'approve', () => ({
        balance_checked: true,
        manager_note: 'For the stocktake Saturday',
      })),
    ],
  },
  {
    name: 'three days that became two',
    flow: 'leave',
    by: 'kofi',
    at: [22, '07:58'],
    values: (x) => ({
      kind: 'Annual leave',
      first_day: x.date(-12),
      last_day: x.date(-10),
      days: 3,
      needs_cover: 'yes',
      colleague: x.id('yusuf'),
      handover: 'Open the workshop at 8 for the glazier and stay until he has signed out.',
    }),
    acts: [
      submit([22, '08:07']),
      ...sendBack(
        'yusuf',
        [21, '09:40'],
        'request',
        'I am with the acrylic people on the last day. I can do the first two.'
      ),
      {
        do: 'submit',
        at: [21, '12:14'],
        values: (x) => ({ last_day: x.date(-11), days: 2 }),
      },
      ...decide('yusuf', [21, '16:02'], 'agree', () => ({ rota_checked: true })),
      ...decide('tomasz', [19, '11:46'], 'approve', () => ({ balance_checked: true })),
    ],
  },
  {
    name: 'study leave in opening week',
    flow: 'leave',
    by: 'yusuf',
    at: [17, '14:29'],
    values: (x) => ({
      kind: 'Study leave',
      first_day: x.date(-6),
      last_day: x.date(-2),
      days: 5,
      needs_cover: 'no',
    }),
    acts: [
      submit([17, '14:34']),
      ...because(
        'marcus',
        [15, '10:51'],
        'reject',
        'The water lab opens that week and you are the only one who can reset the pumps. Any week after it is fine.'
      ),
    ],
  },
  {
    name: 'a cancelled flight',
    flow: 'leave',
    by: 'dilys',
    at: [15, '09:02'],
    values: (x) => ({
      kind: 'Annual leave',
      first_day: x.date(-7),
      last_day: x.date(-4),
      days: 4,
      needs_cover: 'yes',
      colleague: x.id('beatriz'),
      handover: 'Post at 10, invoices to Rosalind, and the alarm code is with Tomasz.',
    }),
    acts: [
      submit([15, '09:20']),
      ...decide('beatriz', [14, '13:15'], 'agree', () => ({ rota_checked: true })),
      {
        do: 'withdraw',
        at: [13, '08:44'],
        reason: 'The airline cancelled the flight, so I am not going. I will ask again for spring.',
      },
    ],
  },
  {
    name: 'approved the wrong one',
    flow: 'leave',
    by: 'hana',
    at: [12, '11:38'],
    values: (x) => ({
      kind: 'Annual leave',
      first_day: x.date(18),
      last_day: x.date(20),
      days: 3,
      needs_cover: 'no',
    }),
    acts: [
      submit([12, '11:41']),
      ...decide('marcus', [11, '09:55'], 'approve', () => ({ balance_checked: true })),
      {
        do: 'undo',
        by: 'marcus',
        at: [11, '10:07'],
        reason: 'I approved the wrong request. Yusuf asked for the same days.',
      },
      {
        do: 'send back',
        by: 'marcus',
        at: [11, '10:16'],
        to: 'request',
        comment:
          'Yusuf is at the model makers meeting on these days and one of you has to be here. Can you move it a week?',
      },
      {
        do: 'submit',
        at: [10, '08:49'],
        values: (x) => ({ first_day: x.date(23), last_day: x.date(25) }),
      },
      ...decide('marcus', [10, '13:30'], 'approve', () => ({
        balance_checked: true,
        manager_note: 'Thank you for moving it',
      })),
    ],
  },
  {
    name: 'withdrawn and brought back',
    flow: 'leave',
    by: 'arjun',
    at: [6, '12:20'],
    values: (x) => ({
      kind: 'Family leave',
      first_day: x.date(5),
      last_day: x.date(6),
      days: 2,
      needs_cover: 'no',
    }),
    acts: [
      submit([6, '12:24']),
      { do: 'withdraw', at: [5, '09:10'], reason: 'My sister can take her instead.' },
      { do: 'reopen', at: [5, '15:32'] },
    ],
  },
  {
    name: 'the supervisor asks the assistant',
    flow: 'leave',
    by: 'owen',
    at: [2, '17:06'],
    values: (x) => ({
      kind: 'Annual leave',
      first_day: x.date(10),
      last_day: x.date(14),
      days: 5,
      needs_cover: 'yes',
      colleague: x.id('arjun'),
      handover: 'You have done the till count with me twice. Priyanka signs the cash sheet.',
    }),
    acts: [submit([2, '17:15'])],
  },
  {
    name: 'exam days',
    flow: 'leave',
    by: 'leilani',
    at: [2, '09:26'],
    values: (x) => ({
      kind: 'Study leave',
      first_day: x.date(21),
      last_day: x.date(22),
      days: 2,
      needs_cover: 'no',
    }),
    acts: [submit([2, '09:30']), claim('priyanka', [1, '11:12'])],
  },
]

const equipment: readonly Story[] = [
  {
    name: 'kit for the village school',
    flow: 'equipment',
    by: 'leilani',
    at: [26, '14:03'],
    values: (x) => ({
      items: ['Fossil handling kit', 'Folding tables, set of 6'],
      collect_on: x.date(-22),
      return_by: x.date(-21),
      used_for: 'Fossil afternoon, two classes',
      where: 'Off site',
      site_address: 'Lower Fennick primary school',
      day_phone: '555 0117',
    }),
    acts: [
      submit([26, '14:09']),
      ...decide('kofi', [24, '08:31'], 'issue', () => ({
        asset_tags: 'K-014, T-101 to T-106',
        condition_out: 'Good',
      })),
      ...decide('kofi', [21, '16:40'], 'returned', (x) => ({
        returned_on: x.date(-21),
        condition_back: 'Good',
        cases_wiped: true,
        received_by: MARKS.kofi,
      })),
    ],
  },
  {
    name: 'speaker for the evening talk',
    flow: 'equipment',
    by: 'owen',
    at: [25, '09:44'],
    values: (x) => ({
      items: ['Portable speaker and microphone', 'Projector and screen'],
      collect_on: x.date(-24),
      return_by: x.date(-23),
      used_for: 'Evening talk about comets',
      where: 'In the museum',
    }),
    acts: [
      submit([25, '09:47']),
      claim('kofi', [25, '10:20']),
      {
        do: 'take over',
        by: 'tomasz',
        at: [24, '09:15'],
        reason: 'Kofi is out sick today and Owen needs it by noon.',
      },
      finish('tomasz', [24, '09:38'], 'issue', () => ({
        asset_tags: 'A-003, P-002',
        condition_out: 'Worn but working',
      })),
      ...decide('kofi', [22, '15:05'], 'returned', (x) => ({
        returned_on: x.date(-23),
        condition_back: 'Good',
        repair_note: 'The microphone cable cuts out near the plug. I put a new one on order.',
        received_by: MARKS.kofi,
      })),
    ],
  },
  {
    name: 'microscopes with clips missing',
    flow: 'equipment',
    by: 'hana',
    at: [20, '10:12'],
    values: (x) => ({
      items: ['Microscopes, set of 12'],
      collect_on: x.date(-18),
      return_by: x.date(-14),
      used_for: 'Sand grains week in the Earth hall',
      where: 'In the museum',
    }),
    acts: [
      submit([20, '10:18']),
      ...decide('kofi', [19, '13:24'], 'issue', () => ({
        asset_tags: 'M-020 to M-031',
        condition_out: 'Good',
      })),
      ...decide('tomasz', [13, '11:09'], 'returned', (x) => ({
        returned_on: x.date(-14),
        condition_back: 'Something is missing',
        repair_note: 'Slide clips are gone on M-024 and M-029. Hana found one in the sand tray.',
        received_by: MARKS.tomasz,
      })),
    ],
  },
  {
    name: 'tables that never came back',
    flow: 'equipment',
    by: 'priyanka',
    at: [18, '16:33'],
    values: (x) => ({
      items: ['Folding tables, set of 6', 'Two-way radios'],
      collect_on: x.date(-16),
      return_by: x.date(-12),
      used_for: 'Volunteer recruitment weekend',
      where: 'Off site',
      site_address: 'Merrowbank market hall',
      day_phone: '555 0142',
    }),
    acts: [
      submit([18, '16:41']),
      ...decide('kofi', [17, '09:06'], 'issue', () => ({
        asset_tags: 'T-107 to T-112, R-004, R-005',
        condition_out: 'Good',
      })),
    ],
  },
  {
    name: 'telescope for the star party',
    flow: 'equipment',
    by: 'leilani',
    at: [9, '13:52'],
    values: (x) => ({
      items: ['Telescope', 'Folding tables, set of 6'],
      collect_on: x.date(-7),
      return_by: x.date(1),
      used_for: 'Star party with the astronomy club',
      where: 'Off site',
      site_address: 'Stowe Hill car park',
      day_phone: '555 0117',
    }),
    acts: [
      submit([9, '14:00']),
      ...decide('kofi', [7, '10:44'], 'issue', () => ({
        asset_tags: 'S-001, T-101 to T-106',
        condition_out: 'Good',
      })),
    ],
  },
  {
    name: 'projector with a dead lamp',
    flow: 'equipment',
    by: 'yusuf',
    at: [5, '11:27'],
    values: (x) => ({
      items: ['Projector and screen'],
      collect_on: x.date(-3),
      return_by: x.date(-3),
      used_for: 'Showing the wave tank drawings to the volunteers',
      where: 'In the museum',
    }),
    acts: [
      submit([5, '11:30']),
      claim('kofi', [5, '13:41']),
      {
        do: 'cancel',
        by: 'tomasz',
        at: [4, '10:02'],
        reason: 'The projector lamp failed this morning. Use the fixed one in the lecture theatre.',
      },
    ],
  },
  {
    name: 'handed back to the pool',
    flow: 'equipment',
    by: 'owen',
    at: [2, '10:48'],
    values: (x) => ({
      items: ['Two-way radios'],
      collect_on: x.date(1),
      return_by: x.date(3),
      used_for: 'Half-term queue at the front door',
      where: 'In the museum',
    }),
    acts: [
      submit([2, '10:52']),
      claim('kofi', [2, '14:15']),
      {
        do: 'release',
        by: 'kofi',
        at: [1, '08:36'],
        reason: 'Two batteries are still on order. I am off tomorrow, so anyone can hand them out.',
      },
    ],
  },
]

const proposals: readonly Story[] = [
  {
    name: 'a stone from the sky',
    flow: 'proposal',
    by: 'yusuf',
    at: [31, '13:12'],
    values: (x) => ({
      title: 'Hold a meteorite',
      gallery: 'Earth hall',
      summary:
        'A piece of iron that fell from the sky, on a chain, at the height of a child. Next to it lies a kitchen weight of the same size. People lift one and then the other.',
      audience: ['Primary schools', 'Families', 'Adults'],
      opens_on: x.date(15),
      floor_area: 4,
      hands_on: 'yes',
      hazards:
        'It weighs 6 kg and can fall on a foot. It holds nickel, and some people react to it.',
      sketch: 'meteorite-stand.pdf',
    }),
    acts: [
      submit([31, '13:30']),
      ...decide('marcus', [31, '16:48'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note: 'Hana checked the piece. It has no research value, so it may be touched.',
      })),
      ...decide('kofi', [29, '10:09'], 'approve', () => ({
        safety_controls:
          'A chain that stops it 20 cm above the floor, a rubber mat, and a line about nickel on the label.',
        safety_signature: MARKS.kofi,
      })),
      ...decide('beatriz', [27, '14:52'], 'approve', () => ({
        build_cost: 780,
        yearly_cost: 40,
        fund: 'Exhibition fund',
      })),
      ...committee(
        ['hana', [27, '16:05'], 'approve', 'I would have asked for this myself.'],
        ['rosalind', [26, '08:44'], 'approve', 'The cheapest thing we have ever approved.'],
        ['tomasz', [25, '13:20'], 'approve', 'With the chain, yes.'],
        ['priyanka', [23, '11:31'], 'approve', 'The guides want it on the first stop of the tour.']
      ),
    ],
  },
  {
    name: 'forty years of lost property',
    flow: 'proposal',
    by: 'arjun',
    at: [26, '15:55'],
    values: (x) => ({
      title: 'Left behind',
      gallery: 'Temporary gallery',
      summary:
        'What people forgot here in forty years: 212 umbrellas, one wedding shoe, a trumpet. Each has the date and the place where we found it. Whoever knows their own thing may take it home.',
      audience: ['Families', 'Adults'],
      opens_on: x.date(25),
      floor_area: 35,
      hands_on: 'no',
      sketch: 'lost-property-shelves.pdf',
    }),
    acts: [
      submit([26, '16:10']),
      ...decide('marcus', [24, '09:33'], 'approve', () => ({
        plan_fit: 'Reasonable',
        curator_note: 'It is not in the plan and I do not care. Everybody I told it to smiled.',
      })),
      ...decide('beatriz', [21, '10:20'], 'approve', () => ({
        build_cost: 1350,
        yearly_cost: 0,
        fund: 'Exhibition fund',
      })),
      ...committee(
        ['priyanka', [20, '09:02'], 'approve', 'Arjun should write the labels. Nobody else.'],
        ['tomasz', [19, '14:36'], 'approve', 'The shelves from the old shop will carry it.'],
        ['hana', [17, '15:11'], 'approve', 'Leave out anything with a name or an address on it.'],
        ['rosalind', [16, '09:27'], 'approve', 'Yes. Budget the trumpet as priceless.']
      ),
    ],
  },
  {
    name: 'fog in the water lab',
    flow: 'proposal',
    by: 'leilani',
    at: [23, '10:41'],
    values: (x) => ({
      title: 'Inside a cloud',
      gallery: 'Water lab',
      summary:
        'A small room full of cold fog. You lose sight of your own hand, and then a fan clears it in ten seconds. A child who stood in it knows what a cloud is.',
      audience: ['Under fives', 'Primary schools', 'Families'],
      opens_on: x.date(50),
      floor_area: 12,
      hands_on: 'yes',
      hazards:
        'A wet floor, people who bump into each other, and fear in a small room without a view.',
      sketch: 'fog-room-section.pdf',
    }),
    acts: [
      submit([23, '11:02']),
      ...decide('marcus', [22, '12:18'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note: 'It uses the chiller that we already own and nobody uses.',
      })),
      ...decide('tomasz', [18, '16:31'], 'approve', () => ({
        safety_controls:
          'Six people at most, a grating instead of a floor, a light strip to the exit and a stop button on both sides.',
        safety_signature: MARKS.tomasz,
      })),
      ...decide('rosalind', [16, '15:07'], 'approve', () => ({
        build_cost: 9700,
        yearly_cost: 1800,
        fund: 'Donor restricted fund',
      })),
      ...committee(
        [
          'tomasz',
          [15, '10:14'],
          'approve',
          'My conditions are in the check. No room without them.',
        ],
        [
          'priyanka',
          [14, '13:25'],
          'approve',
          'Schools will queue for it, so plan the queue as well.',
        ],
        ['rosalind', [13, '09:50'], 'approve', 'The donor asked for something about weather.'],
        ['hana', [10, '14:03'], 'approve', 'Yes, away from the paper collection. Fog travels.']
      ),
    ],
  },
  {
    name: 'sound you can see',
    flow: 'proposal',
    by: 'yusuf',
    at: [32, '09:50'],
    values: (x) => ({
      title: 'Sound you can see',
      gallery: 'Machines hall',
      summary:
        'Sand on a metal plate moves into patterns when the plate sings. Visitors turn a dial and watch the pattern change. Nobody needs to read a panel first.',
      audience: ['Primary schools', 'Families'],
      opens_on: x.date(30),
      floor_area: 14,
      hands_on: 'yes',
      hazards: 'Loud tones close to the plate, fine sand on the floor, and a hot amplifier.',
      sketch: 'sound-plate-layout.pdf',
    }),
    acts: [
      submit([32, '10:25']),
      ...decide('marcus', [30, '13:40'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note: 'It fills the dead corner by the lift. Cheap to run and hard to break.',
      })),
      ...decide('tomasz', [28, '15:18'], 'approve', () => ({
        safety_controls:
          'Limit the output to 80 dB at the rail, put a brush and mat under the plate, and close the amplifier in a vented box.',
        safety_signature: MARKS.tomasz,
      })),
      ...decide('beatriz', [25, '11:32'], 'approve', () => ({
        build_cost: 6400,
        yearly_cost: 350,
        fund: 'Exhibition fund',
      })),
      ...committee(
        [
          'tomasz',
          [23, '10:05'],
          'approve',
          'The noise limit makes it safe for the attendants too.',
        ],
        ['priyanka', [22, '14:47'], 'approve', 'Schools ask for sound every year. Yes.'],
        ['rosalind', [21, '09:18'], 'approve', 'Inside the fund and no new staff.'],
        [
          'hana',
          [20, '15:42'],
          'approve',
          'Approved by all four of us. Yusuf, bring a first plate to the next meeting so we can hear it in the hall.',
        ]
      ),
    ],
  },
  {
    name: 'rocks that remember',
    flow: 'proposal',
    by: 'hana',
    at: [28, '11:22'],
    values: (x) => ({
      title: 'Rocks that remember',
      gallery: 'Temporary gallery',
      summary:
        'Twelve rocks, each with one event in it: a flood, a fire, a fall from space. The visitor reads the rock first and the label second. Loans from two collections.',
      audience: ['Secondary schools', 'Adults'],
      opens_on: x.date(60),
      floor_area: 90,
      hands_on: 'no',
      partner_email: 'loans@aldermere-museum.example.org',
    }),
    acts: [
      submit([28, '12:01']),
      ...decide('marcus', [26, '10:36'], 'approve', () => ({
        plan_fit: 'Reasonable',
        curator_note: 'A beautiful idea. The loan insurance is what worries me.',
      })),
      ...decide('rosalind', [22, '16:20'], 'approve', () => ({
        build_cost: 38500,
        yearly_cost: 0,
        fund: 'Not funded yet',
      })),
      ...committee([
        'priyanka',
        [16, '11:55'],
        'reject',
        'We like it and we cannot pay for it this year. Insurance alone is 9,000. Bring it back in autumn with one lender instead of two.',
      ]),
    ],
  },
  {
    name: 'build a bridge',
    flow: 'proposal',
    by: 'leilani',
    at: [21, '13:08'],
    values: (x) => ({
      title: 'Build a bridge',
      gallery: 'Machines hall',
      summary: 'Children build a bridge from foam blocks and walk over it.',
      audience: ['Under fives', 'Primary schools'],
      opens_on: x.date(40),
      floor_area: 30,
      hands_on: 'yes',
      hazards: 'Falls.',
    }),
    acts: [
      submit([21, '13:21']),
      ...sendBack(
        'marcus',
        [20, '10:27'],
        'proposal',
        'I want to say yes to this. Tell the committee how high they can fall, how many children at once, and who puts the blocks back.'
      ),
      {
        do: 'submit',
        at: [18, '15:16'],
        values: () => ({
          summary:
            'Children build a bridge from foam blocks and walk over it. Six at a time, with a volunteer who also resets the blocks. It is the only thing in the hall that is better with strangers.',
          hazards:
            'A fall of 40 cm at most, onto a foam floor. Pinched fingers between blocks. Running into the queue for the loom.',
          sketch: 'bridge-floor-and-queue.pdf',
        }),
      },
      ...decide('marcus', [17, '11:35'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note: 'Much better. The volunteer is the part to protect when money gets tight.',
      })),
      ...decide('kofi', [15, '14:12'], 'approve', () => ({
        safety_controls:
          'Foam floor to 1.5 m on every side, no block above 40 cm, and a barrier on the loom side.',
        safety_signature: MARKS.kofi,
      })),
      ...decide('beatriz', [12, '09:37'], 'approve', () => ({
        build_cost: 11200,
        yearly_cost: 900,
        fund: 'Donor restricted fund',
      })),
      ...(COMMITTEE_NEEDS_EVERYONE
        ? [vote('tomasz', [9, '11:02'], 'The barrier on the loom side is what I needed.')]
        : [claim('rosalind', [8, '13:29'])]),
      {
        do: 'send back',
        by: 'rosalind',
        at: [8, '13:38'],
        to: 'costing',
        comment:
          'The yearly cost leaves out the volunteer lead, four hours a week. Put it in, then we decide.',
      },
      ...decide('beatriz', [6, '10:14'], 'approve', () => ({
        build_cost: 11200,
        yearly_cost: 5100,
        fund: 'Donor restricted fund',
      })),
      // Leilani, who asks for the bridge, never sees the cost, so she does not see this thread (ADR 0021).
      say(
        'rosalind',
        [5, '09:50'],
        'The volunteer lead starts at Easter. Does 5,100 count a whole year?',
        {
          about: 'yearly_cost',
        }
      ),
      say(
        'beatriz',
        [5, '10:26'],
        'It does. The first year costs about 3,400, but the fund asks for a full one.',
        {
          reply: true,
        }
      ),
    ],
  },
  {
    name: 'animals after dark',
    flow: 'proposal',
    by: 'yusuf',
    at: [15, '16:07'],
    values: (x) => ({
      title: 'Night shift',
      gallery: 'Earth hall',
      summary:
        'The hall goes dark every hour for six minutes and the night animals light up one after another. The rest of the hour the cases look as they do now.',
      audience: ['Families', 'Adults'],
      opens_on: x.date(45),
      floor_area: 120,
      hands_on: 'no',
      sketch: 'night-shift-lighting-plan.pdf',
    }),
    acts: [
      submit([15, '16:30']),
      ...decide('marcus', [13, '09:08'], 'approve', () => ({
        plan_fit: 'Reasonable',
        curator_note: 'Check with front of house. Six dark minutes an hour changes their job.',
      })),
      ...decide('beatriz', [10, '14:55'], 'approve', () => ({
        build_cost: 7300,
        yearly_cost: 420,
        fund: 'Exhibition fund',
      })),
      ...(COMMITTEE_NEEDS_EVERYONE
        ? [
            vote('tomasz', [6, '10:31'], 'The exit signs stay lit, so I have no objection.'),
            vote(
              'priyanka',
              [4, '15:49'],
              'Owen is happy if we skip the first hour on school days.'
            ),
          ]
        : [claim('priyanka', [4, '15:49'])]),
    ],
  },
  {
    name: 'take a lock apart',
    flow: 'proposal',
    by: 'kofi',
    at: [10, '12:44'],
    values: () => ({
      title: 'Take a lock apart',
      gallery: 'Machines hall',
      summary:
        'Four big wooden locks with one open side. You push the key in and see what each pin does. I have built one already and it works.',
      audience: ['Families', 'Secondary schools'],
      floor_area: 6,
      hands_on: 'yes',
      hazards: 'Fingers between the pins. The key is heavy if it falls on a foot.',
      sketch: 'wooden-lock-photo.jpg',
    }),
    acts: [
      submit([10, '12:58']),
      ...decide('marcus', [9, '11:20'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note: 'I have played with the first one. Say yes quickly.',
      })),
      claim('tomasz', [7, '15:36']),
    ],
  },
  {
    // The signature of the safety check stands over a plan that grew after it.
    name: 'a marble run that grew',
    flow: 'proposal',
    by: 'leilani',
    at: [13, '10:07'],
    values: (x) => ({
      title: 'The long marble run',
      gallery: 'Machines hall',
      summary:
        'Visitors clip wooden tracks to a wall and race a marble from the top. A class can build one run together in ten minutes.',
      audience: ['Primary schools', 'Families'],
      opens_on: x.date(45),
      floor_area: 9,
      hands_on: 'yes',
      hazards: 'Marbles on the floor. A track that comes off the wall at head height.',
      sketch: 'marble-wall-front.pdf',
    }),
    acts: [
      submit([13, '10:21']),
      ...decide('marcus', [12, '14:12'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note: 'Schools will ask for it by name. The tracks come from our own workshop.',
      })),
      ...decide('kofi', [11, '08:39'], 'approve', () => ({
        safety_controls:
          'A lip of 5 cm along the floor, marbles of 45 mm or more, and no track above 1.6 m.',
        safety_signature: MARKS.kofi,
      })),
      ...sendBack(
        'beatriz',
        [8, '11:14'],
        'proposal',
        'The price is for 9 square metres and the drawing shows two walls. Which one is it? I cannot cost both.'
      ),
      {
        do: 'submit',
        at: [6, '15:31'],
        values: () => ({
          floor_area: 18,
          hazards:
            'Marbles on the floor. A track that comes off the wall at head height. With two walls, people walk backwards into each other.',
          sketch: 'marble-two-walls.pdf',
        }),
      },
      ...decide('marcus', [5, '09:26'], 'approve', () => ({
        plan_fit: 'Strong',
        curator_note:
          'Two walls it is. The second one can wait until spring if the money is short.',
      })),
    ],
  },
  {
    name: 'half a draft about clouds',
    flow: 'proposal',
    by: 'hana',
    at: [3, '16:44'],
    values: () => ({
      title: 'A cloud indoors',
      gallery: 'Water lab',
      summary: 'Ask Kofi whether the ceiling can take the weight of the tank before writing more.',
      audience: [],
      floor_area: null,
      hands_on: 'yes',
    }),
    acts: [],
  },
]

const purchases: readonly Story[] = [
  {
    name: 'the till that loses the date',
    flow: 'purchase',
    by: 'owen',
    at: [30, '08:51'],
    values: (x) => ({
      supplier: 'Counter and Coin',
      supplier_email: 'hello@counter-coin.example.org',
      lines: [
        { item: 'Till with card reader', quantity: 2, unit_price: 2480 },
        { item: 'Move of the old sales records', quantity: 1, unit_price: 420 },
      ],
      total: 5380,
      needed_by: x.date(-16),
      why: 'Till 2 thinks that it is 1999. Every evening somebody corrects the day by hand.',
      only_supplier: 'no',
      quotes: 'tills-three-quotes.pdf',
    }),
    acts: [
      submit([30, '09:07']),
      ...decide('priyanka', [30, '15:39'], 'approve'),
      ...decide('beatriz', [28, '11:12'], 'approve', () => ({
        budget_code: '2200 Visitor services',
        po_number: 'MSM-2216',
        finance_note: 'The middle quote, and the only one that moves the old records.',
      })),
      ...decide('ingrid', [25, '18:22'], 'approve', () => ({
        director_note: 'Yes. I have paid with a till receipt from 1999 myself.',
        director_signature: MARKS.ingrid,
      })),
    ],
  },
  {
    name: 'a projector for the lecture theatre',
    flow: 'purchase',
    by: 'leilani',
    at: [24, '14:17'],
    values: (x) => ({
      supplier: 'Brightwater Stage and Sound',
      supplier_email: 'quotes@brightwater-stage.example.org',
      lines: [
        { item: 'Laser projector', quantity: 1, unit_price: 6150 },
        { item: 'Ceiling mount and fitting', quantity: 1, unit_price: 700 },
      ],
      total: 6850,
      needed_by: x.date(5),
      why: 'The lamp of the old one costs 480 and lasts one term. In the last talk the slides on red algae were brown.',
      only_supplier: 'no',
      quotes: 'projector-three-quotes.pdf',
    }),
    acts: [
      submit([24, '14:40']),
      ...decide('priyanka', [22, '09:16'], 'approve'),
      ...decide('rosalind', [19, '16:44'], 'approve', () => ({
        budget_code: '2100 Schools and learning',
        po_number: 'MSM-2227',
        finance_note: 'It pays for itself in lamps after four years. I did the sum twice.',
      })),
      ...decide('ingrid', [15, '17:35'], 'approve', () => ({
        director_note: 'Yes. Keep the old one for the school workshops while its last lamp lives.',
        director_signature: MARKS.ingrid,
      })),
    ],
  },
  {
    name: 'glass over the staircase',
    flow: 'purchase',
    by: 'tomasz',
    at: [16, '07:48'],
    values: (x) => ({
      supplier: 'Ashdown Roof Glazing',
      supplier_email: 'office@ashdown-glazing.example.org',
      lines: [
        { item: 'Roof light, laminated glass', quantity: 1, unit_price: 8900 },
        { item: 'Scaffold for three days', quantity: 1, unit_price: 2300 },
      ],
      total: 11200,
      needed_by: x.date(6),
      why: 'It leaks onto the main staircase when the wind is in the west. We have used the same bucket since August.',
      only_supplier: 'no',
      quotes: 'roof-light-three-quotes.pdf',
    }),
    acts: [
      submit([16, '08:02']),
      ...decide('ingrid', [15, '17:52'], 'approve'),
      ...decide('beatriz', [13, '10:47'], 'approve', () => ({
        budget_code: '3100 Building and safety',
        po_number: 'MSM-2235',
        finance_note: 'Three quotes. The lowest one had no scaffold in it.',
      })),
      ...decide('ingrid', [11, '08:36'], 'approve', () => ({
        director_note: 'Yes, and please keep the bucket. It belongs in a museum.',
        director_signature: MARKS.ingrid,
      })),
    ],
  },
  {
    name: 'acrylic for the wave tank',
    flow: 'purchase',
    by: 'yusuf',
    at: [29, '10:06'],
    values: (x) => ({
      supplier: 'Halden Cross Acrylics',
      supplier_email: 'orders@halden-cross.example.org',
      lines: [
        { item: 'Clear sheet, 12 mm, 2 by 1 m', quantity: 3, unit_price: 310 },
        { item: 'Solvent cement, 1 litre', quantity: 2, unit_price: 38 },
      ],
      total: 1180,
      needed_by: x.date(-14),
      why: 'The front of the wave tank has a crack that grows when we fill it.',
      only_supplier: 'no',
      quotes: 'acrylic-quote-halden-cross.pdf',
    }),
    acts: [
      submit([29, '10:31']),
      ...decide('marcus', [28, '08:55'], 'approve'),
      ...decide('beatriz', [28, '14:21'], 'approve', () => ({
        budget_code: '1100 Exhibits',
        po_number: 'MSM-2217',
        finance_note: 'Ordered. They deliver on Tuesdays only.',
      })),
    ],
  },
  {
    name: 'dust extractor',
    flow: 'purchase',
    by: 'kofi',
    at: [27, '08:19'],
    values: (x) => ({
      supplier: 'Northgate Workshop Supply',
      supplier_email: 'sales@northgate-supply.example.org',
      lines: [
        { item: 'Dust extractor, three-phase', quantity: 1, unit_price: 5900 },
        { item: 'Hose and blast gates', quantity: 1, unit_price: 640 },
        { item: 'Fitting, half a day', quantity: 1, unit_price: 360 },
      ],
      total: 6900,
      needed_by: x.date(-5),
      why: 'The old one failed its yearly test. Until it is replaced we cannot cut board indoors.',
      only_supplier: 'no',
      quotes: 'extractor-three-quotes.pdf',
    }),
    acts: [
      submit([27, '08:43']),
      ...decide('tomasz', [27, '09:10'], 'approve'),
      ...decide('beatriz', [25, '15:33'], 'approve', () => ({
        budget_code: '3100 Building and safety',
        po_number: 'MSM-2221',
        finance_note:
          'Three quotes checked. This one is 200 more than the lowest and includes fitting.',
      })),
      ...decide(
        'ingrid',
        [22, '17:02'],
        'approve',
        () => ({
          director_note: 'Yes. Fit it on a Monday when we are closed.',
          director_signature: MARKS.ingrid,
        }),
        3
      ),
    ],
  },
  {
    name: 'cases for the mineral wall',
    flow: 'purchase',
    by: 'hana',
    at: [19, '09:23'],
    values: (x) => ({
      supplier: 'Vitrine and Lock',
      supplier_email: 'projects@vitrine-lock.example.org',
      lines: [
        { item: 'Wall case with alarm contact', quantity: 4, unit_price: 2450 },
        { item: 'Delivery and hanging', quantity: 1, unit_price: 1600 },
      ],
      total: 11400,
      needed_by: x.date(25),
      why: 'Two of the old cases do not close, so the fluorite is in the store and not on show.',
      only_supplier: 'yes',
      only_supplier_reason: 'They made the other eight cases on the wall and hold the profile.',
      quotes: 'vitrine-quote-and-drawing.pdf',
    }),
    acts: [
      submit([19, '09:58']),
      ...decide('marcus', [18, '10:44'], 'approve'),
      ...decide('rosalind', [16, '14:08'], 'approve', () => ({
        budget_code: '1200 Collections care',
        finance_note:
          'There is 7,200 left on this code until year end. The rest would have to come from the reserve.',
      })),
      ...because(
        'ingrid',
        [13, '16:25'],
        'reject',
        'Not from the reserve. Repair the two that do not close now, and put four new cases in next year’s budget. I will support it there.'
      ),
      say(
        'hana',
        [12, '09:14'],
        'Understood. @Marcus Adeyemi can Kofi look at the two hinges before I ask for anything else?'
      ),
      say('marcus', [12, '11:40'], 'He can. Leave the case keys in the workshop box tonight.', {
        reply: true,
      }),
    ],
  },
  {
    name: 'a second coffee machine',
    flow: 'purchase',
    by: 'owen',
    at: [20, '08:55'],
    values: (x) => ({
      supplier: 'Brightwater Coffee Service',
      supplier_email: 'orders@brightwater-coffee.example.org',
      lines: [{ item: 'Two-group espresso machine, refurbished', quantity: 1, unit_price: 2190 }],
      total: 2190,
      needed_by: x.date(5),
      why: 'The queue at the café reaches the cloakroom on Sundays.',
      only_supplier: 'no',
      quotes: 'brightwater-refurbished.pdf',
    }),
    acts: [
      submit([20, '09:10']),
      ...because(
        'priyanka',
        [19, '14:20'],
        'reject',
        'It is the till that is slow, not the machine. I stood there on Sunday and counted. The new till comes first, then we look again.'
      ),
    ],
  },
  {
    name: 'finance asks the director about a drone',
    flow: 'purchase',
    by: 'leilani',
    at: [12, '10:12'],
    values: (x) => ({
      supplier: 'Skyline Hobby',
      supplier_email: 'shop@skyline-hobby.example.org',
      lines: [
        { item: 'Small camera drone', quantity: 1, unit_price: 690 },
        { item: 'Spare battery', quantity: 2, unit_price: 55 },
      ],
      total: 800,
      needed_by: x.date(12),
      why: 'Pupils map the river bank from above and compare it with the 1890 plan.',
      only_supplier: 'no',
      quotes: 'drone-and-batteries.pdf',
    }),
    acts: [
      submit([12, '10:26']),
      ...decide('priyanka', [11, '09:14'], 'approve'),
      ...because(
        'rosalind',
        [9, '11:32'],
        'ask_director',
        'The money is there. Do we want to fly anything over the building and the public?'
      ),
      ...decide('ingrid', [8, '15:05'], 'approve', () => ({
        director_note:
          'Yes, over the river bank only, with the school’s consent forms and never on an open day.',
        director_signature: MARKS.ingrid,
      })),
    ],
  },
  {
    name: 'front of house jackets',
    flow: 'purchase',
    by: 'owen',
    at: [14, '10:50'],
    values: (x) => ({
      supplier: 'Tarn Workwear',
      supplier_email: 'hello@tarn-workwear.example.org',
      lines: [{ item: 'Softshell jacket with museum badge', quantity: 14, unit_price: 82 }],
      total: 1148,
      needed_by: x.date(10),
      why: 'The door team stands outside in the rain with last winter’s fleeces.',
      only_supplier: 'no',
      quotes: 'jackets-quote.pdf',
    }),
    acts: [
      submit([14, '11:02']),
      ...sendBack(
        'priyanka',
        [13, '09:36'],
        'request',
        'Fourteen? Two people have left since you made the list. Please check the sizes too, last time we had five spare smalls.'
      ),
      {
        do: 'submit',
        at: [11, '16:18'],
        values: () => ({
          lines: [{ item: 'Softshell jacket with museum badge', quantity: 12, unit_price: 82 }],
          total: 984,
          quotes: 'jackets-quote-12-with-sizes.pdf',
        }),
      },
      ...decide('priyanka', [10, '08:47'], 'approve'),
      claim('beatriz', [9, '13:03']),
      {
        do: 'take over',
        by: 'rosalind',
        at: [4, '15:14'],
        reason: 'Beatriz is with the auditors today and the jackets are needed before half-term.',
      },
      say(
        'owen',
        [2, '08:31'],
        '@Rosalind Pike the supplier holds this price until the end of the week.'
      ),
      say('rosalind', [1, '16:50'], 'First thing tomorrow. The auditors leave tonight.', {
        reply: true,
      }),
    ],
  },
  {
    name: 'the same jackets again',
    flow: 'purchase',
    by: 'arjun',
    at: [12, '12:32'],
    values: () => ({
      supplier: 'Tarn Workwear',
      supplier_email: 'hello@tarn-workwear.example.org',
      lines: [{ item: 'Softshell jacket, size M', quantity: 4, unit_price: 82 }],
      total: 328,
      why: 'We get wet at the door and nobody has ordered anything yet.',
      only_supplier: 'no',
    }),
    acts: [
      submit([12, '12:37']),
      {
        do: 'cancel',
        by: 'rosalind',
        at: [11, '09:28'],
        reason: 'Owen has the same jackets on his request, for the whole team. His goes ahead.',
      },
    ],
  },
  {
    name: 'boiler valve',
    flow: 'purchase',
    by: 'tomasz',
    at: [11, '07:42'],
    values: (x) => ({
      supplier: 'Greyfield Heating',
      supplier_email: 'service@greyfield-heating.example.org',
      lines: [
        { item: 'Three-way valve and actuator', quantity: 1, unit_price: 4150 },
        { item: 'Drain, fit and test', quantity: 1, unit_price: 1450 },
      ],
      total: 5600,
      needed_by: x.date(3),
      why: 'The valve sticks open, so the Earth hall is at 26 degrees and the store beside it is too dry.',
      only_supplier: 'yes',
      only_supplier_reason: 'They hold the service contract. Another firm would end the warranty.',
      quotes: 'greyfield-valve-quote.pdf',
    }),
    acts: [
      submit([11, '07:55']),
      ...decide('ingrid', [10, '18:05'], 'approve', undefined, 2),
      ...decide('beatriz', [9, '10:26'], 'approve', () => ({
        budget_code: '3100 Building and safety',
        po_number: 'MSM-2239',
        finance_note: 'The warranty point is right, I read the contract. The money is there.',
      })),
    ],
  },
  {
    name: 'office chairs',
    flow: 'purchase',
    by: 'dilys',
    at: [6, '14:38'],
    values: (x) => ({
      supplier: 'Second Desk',
      supplier_email: 'shop@second-desk.example.org',
      lines: [{ item: 'Refurbished office chair', quantity: 7, unit_price: 140 }],
      total: 980,
      needed_by: x.date(8),
      why: 'Three chairs in the shared office have no working back rest. Seven gets the lower price.',
      only_supplier: 'no',
      quotes: 'second-desk-basket.pdf',
    }),
    acts: [
      submit([6, '14:51']),
      ...decide('ingrid', [5, '08:13'], 'approve', undefined, 2),
      {
        do: 'reassign',
        by: 'rosalind',
        to: 'beatriz',
        at: [3, '09:42'],
        reason: 'Beatriz arranged the last chairs and has the account there.',
      },
    ],
  },
  {
    name: 'light strips',
    flow: 'purchase',
    by: 'yusuf',
    at: [1, '10:39'],
    values: (x) => ({
      supplier: 'Lumen Yard',
      supplier_email: 'trade@lumen-yard.example.org',
      lines: [
        { item: 'Warm white strip, 5 m', quantity: 6, unit_price: 31 },
        { item: 'Driver, dimmable', quantity: 2, unit_price: 41 },
      ],
      total: 268,
      needed_by: x.date(15),
      why: 'A test row for Night shift, so the committee can see the light level before it decides.',
      only_supplier: 'no',
    }),
    acts: [submit([1, '10:55'])],
  },
  {
    name: 'badge paper and lanyards',
    flow: 'purchase',
    by: 'owen',
    at: [18, '09:27'],
    values: (x) => ({
      supplier: 'Second Desk',
      supplier_email: 'shop@second-desk.example.org',
      lines: [
        { item: 'Visitor badge roll, 500', quantity: 8, unit_price: 27 },
        { item: 'Lanyard, box of 100', quantity: 2, unit_price: 46 },
      ],
      total: 322,
      needed_by: x.date(-6),
      why: 'School groups take 120 badges a day in spring and we are on the last roll.',
      only_supplier: 'no',
    }),
    acts: [
      submit([18, '09:38']),
      ...decide('priyanka', [17, '12:22'], 'approve'),
      ...decide('rosalind', [15, '10:48'], 'approve', () => ({
        budget_code: '2200 Visitor services',
        po_number: 'MSM-2231',
        finance_note: 'Ordered with the office paper, so there is no delivery fee.',
      })),
    ],
  },
]

const incidents: readonly Story[] = [
  {
    name: 'wet floor at the entrance',
    flow: 'incident',
    by: 'arjun',
    at: [27, '10:15'],
    values: (x) => ({
      happened_on: x.date(-27),
      happened_at: '09:40',
      place: 'Entrance and shop',
      kind: 'Near miss',
      account:
        'It rained hard before we opened. A man slid on the tiles inside the first door and caught the rail. He said he was fine and went on to the galleries.',
      serious: 'no',
      photo: 'entrance-tiles.jpg',
    }),
    acts: [
      submit([27, '10:24']),
      ...decide(
        'kofi',
        [26, '08:22'],
        'close',
        (x) => ({
          cause: 'The mat was in the wash and nobody put the spare one down.',
          action:
            'There are two spare mats in the cleaners’ cupboard now, and it is on the opening list.',
          action_owner: x.id('owen'),
          action_by: x.date(-25),
        }),
        17
      ),
    ],
  },
  {
    name: 'cut hand in the shop',
    flow: 'incident',
    by: 'owen',
    at: [22, '16:52'],
    values: (x) => ({
      happened_on: x.date(-22),
      happened_at: '15:55',
      place: 'Entrance and shop',
      kind: 'Injury',
      account:
        'A shelf edge in the shop cut a volunteer across the palm while they filled the postcard rack. I cleaned it and put a dressing on.',
      serious: 'no',
      injured_person: 'Volunteer, shop',
      treatment: 'First aid here',
      witness_name: 'The second volunteer on shift',
      witness_phone: '555 0163',
    }),
    acts: [
      submit([22, '17:04']),
      ...decide(
        'tomasz',
        [20, '09:27'],
        'close',
        (x) => ({
          cause: 'A burr on the shelf edge from when we cut it to fit.',
          action: 'Filed and capped every edge on that unit. Kofi checks the other two.',
          action_owner: x.id('kofi'),
          action_by: x.date(-17),
        }),
        22
      ),
    ],
  },
  {
    name: 'finger in the loom door',
    flow: 'incident',
    by: 'leilani',
    at: [16, '14:46'],
    values: (x) => ({
      happened_on: x.date(-16),
      happened_at: '13:20',
      place: 'Machines hall',
      kind: 'Injury',
      account:
        'A pupil put a hand in the hinge side of the loom case door as a classmate closed it. The teacher rang the parents and they went to have it looked at. No break, two stitches.',
      serious: 'yes',
      injured_person: 'Visitor, school group',
      treatment: 'Went to hospital',
      witness_name: 'The class teacher',
      witness_email: 'office@fennick-school.example.org',
    }),
    acts: [
      submit([16, '15:11']),
      ...decide(
        'kofi',
        [15, '08:40'],
        'close',
        (x) => ({
          cause: 'The case door has an open hinge gap of 14 mm and swings freely.',
          action:
            'Locked the door the same afternoon. Fitted a finger guard and a slow closer on all five cases of that type.',
          action_owner: x.id('kofi'),
          action_by: x.date(-12),
        }),
        48
      ),
      ...decide('ingrid', [14, '10:33'], 'sign_off', () => ({
        board_note:
          'I called the school myself. The board gets this at the next meeting, with the photos of the new guards.',
      })),
    ],
  },
  {
    name: 'pump in the water lab',
    flow: 'incident',
    by: 'kofi',
    at: [9, '16:10'],
    values: (x) => ({
      happened_on: x.date(-9),
      happened_at: '15:30',
      place: 'Water lab',
      kind: 'Damage to an exhibit',
      account: 'The pump broke and there was water on the floor.',
      serious: 'no',
    }),
    acts: [
      submit([9, '16:12']),
      ...sendBack(
        'tomasz',
        [8, '08:58'],
        'report',
        'Which pump, how much water, and did it reach the cable duct? Someone has to be able to read this in a year.'
      ),
      {
        do: 'submit',
        at: [7, '12:09'],
        values: () => ({
          account:
            'The seal on the left pump of the river table failed. About 60 litres ran toward the emergency exit. The cable duct is on the other side and stayed dry. I shut the valve and mopped up.',
          photo: 'river-table-left-pump.jpg',
        }),
      },
      ...decide(
        'tomasz',
        [6, '14:31'],
        'close',
        (x) => ({
          cause: 'The seal was four years old. They last three.',
          action: 'New seals on both pumps, and a yearly date in the maintenance book.',
          action_owner: x.id('kofi'),
          action_by: x.date(-4),
        }),
        19
      ),
    ],
  },
  {
    name: 'loose panel over the queue',
    flow: 'incident',
    by: 'arjun',
    at: [6, '11:48'],
    values: (x) => ({
      happened_on: x.date(-6),
      happened_at: '11:15',
      place: 'Courtyard',
      kind: 'Near miss',
      account:
        'A panel of the canopy came down in the wind where the ticket queue stands on Saturdays. Nobody was there. I put cones around it.',
      serious: 'no',
      photo: 'canopy-panel-on-the-ground.jpg',
    }),
    acts: [
      submit([6, '11:59']),
      say('kofi', [5, '08:40'], 'Is that the panel by the ticket window, or the one next to it?', {
        about: 'photo',
      }),
      say('arjun', [5, '09:02'], 'Next to it. I marked it with yellow tape.', { reply: true }),
    ],
  },
  {
    name: 'van against the gate',
    flow: 'incident',
    by: 'dilys',
    at: [2, '13:11'],
    values: (x) => ({
      happened_on: x.date(-2),
      happened_at: '12:50',
      place: 'Courtyard',
      kind: 'Damage to the building',
      account:
        'The parcel van reversed into the left gate post. The gate still closes but not flush. I have the driver’s company and the time.',
      serious: 'no',
      photo: 'gate-post-left.jpg',
      witness_name: 'The driver',
      witness_phone: '555 0188',
    }),
    acts: [submit([2, '13:24']), claim('kofi', [1, '09:03'])],
  },
  {
    name: 'fall from the workshop ladder',
    flow: 'incident',
    by: 'yusuf',
    at: [4, '15:20'],
    values: (x) => ({
      happened_on: x.date(-4),
      happened_at: '14:35',
      place: 'Workshop',
      kind: 'Injury',
      account:
        'The ladder foot slipped on sawdust while I was at the third step. I came down on my hip. I stayed home the next morning and I am fine.',
      serious: 'yes',
      injured_person: 'Staff, Yusuf Karaca',
      treatment: 'First aid here',
    }),
    acts: [
      submit([4, '15:41']),
      ...decide(
        'tomasz',
        [2, '16:06'],
        'close',
        (x) => ({
          cause:
            'Sawdust on the floor, because the new extractor is not fitted yet, and a worn ladder foot.',
          action:
            'The ladder is scrapped. We sweep before every ladder job until the extractor runs.',
          action_owner: x.id('tomasz'),
          action_by: x.date(1),
        }),
        27
      ),
    ],
  },
]

const rooms: readonly Story[] = [
  {
    name: 'volunteer evening',
    flow: 'room',
    by: 'priyanka',
    at: [28, '09:36'],
    values: (x) => ({
      room: 'Lecture theatre',
      day: x.date(-19),
      starts: '18:00',
      ends: '20:30',
      about: 'New volunteers, first evening',
      people: 45,
      layout: 'Rows',
      extras: ['Projector', 'Hearing loop', 'Step-free seating at the front'],
      drinks: true,
    }),
    acts: [submit([28, '09:41'])],
  },
  {
    name: 'budget round',
    flow: 'room',
    by: 'rosalind',
    at: [19, '11:51'],
    values: (x) => ({
      room: 'Board room',
      day: x.date(-15),
      starts: '09:30',
      ends: '12:00',
      about: 'Budget round with the heads',
      people: 6,
      layout: 'One table',
      extras: ['Whiteboard'],
      drinks: true,
    }),
    acts: [submit([19, '11:53'])],
  },
  {
    name: 'teacher preview',
    flow: 'room',
    by: 'leilani',
    at: [11, '15:03'],
    values: (x) => ({
      room: 'Workshop classroom',
      day: x.date(-3),
      starts: '16:15',
      ends: '17:45',
      about: 'Preview of the spring programme for teachers',
      people: 18,
      layout: 'Groups of six',
      extras: ['Projector', 'Whiteboard'],
      drinks: true,
    }),
    acts: [submit([11, '15:12'])],
  },
  {
    name: 'exhibits committee',
    flow: 'room',
    by: 'hana',
    at: [3, '10:07'],
    values: (x) => ({
      room: 'Board room',
      day: x.date(5),
      starts: '14:00',
      ends: '15:30',
      about: 'Exhibits Committee: the bridge and Night shift',
      people: 5,
      layout: 'Leave it as it is',
      extras: [],
      drinks: false,
    }),
    acts: [submit([3, '10:10'])],
  },
]

/** Every submission of the demo organization. */
export const STORIES: readonly Story[] = [
  ...travel,
  ...leave,
  ...equipment,
  ...proposals,
  ...purchases,
  ...incidents,
  ...rooms,
]
