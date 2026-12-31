// Issue #295, DE-4: the requests of the demo organization that people open
// first, written by hand. They hold what the generated ones (generate.ts) do
// not have: long discussions, an undo, a second approval after a change, an
// escalation, a cancellation, a draft and a request that reaches nobody.

import type { JsonValue } from '../../engine/definition.js'
import { FLOWS } from './flows/index.js'
import { costCenterOf, homeOf } from './generate.js'
import type { PersonKey } from './people.js'
import {
  type Act,
  claim,
  decide,
  type Facts,
  type Moment,
  type Story,
  say,
  sendBack,
  submit,
  timeOf,
  type Values,
  vote,
  voteFor,
} from './script.js'
import { markOf } from './signatures.js'

type Data = Readonly<Record<string, JsonValue>>

type Line = readonly [description: string, unitPrice: number, quantity: number]

const linesOf = (lines: readonly Line[]): readonly JsonValue[] =>
  lines.map(([description, unit_price, quantity]) => ({ description, quantity, unit_price }))
const totalOf = (lines: readonly Line[]): number =>
  lines.reduce((sum, [, price, quantity]) => sum + price * quantity, 0)

/** A purchase requisition with the usual answers and the ones that are its own. */
function requisition(
  by: PersonKey,
  at: Moment,
  title: string,
  vendor: string,
  lines: readonly Line[],
  business_purpose: string,
  own: (facts: Facts) => Data,
  acts: readonly Act[]
): Story {
  return {
    name: title,
    flow: 'purchase',
    by,
    at,
    values: (x) => ({
      title,
      department: homeOf(by),
      needed_by: x.date(20 - at[0]),
      vendor_name: vendor,
      vendor_status: 'Active vendor',
      lines: linesOf(lines),
      total: totalOf(lines),
      fund_type: 'Department operating budget',
      cost_center: costCenterOf(by),
      business_purpose,
      sourcing: 'Competitive quotations',
      ...own(x),
    }),
    acts,
  }
}

const financeSigned: Values = () => ({
  budget_verified: true,
  finance_signature: markOf('robert'),
})

const purchases: readonly Story[] = [
  requisition(
    'monica',
    [8, '09:12'],
    'Universal testing machine, 600 kN',
    'Ostrander Test Systems',
    [
      ['Universal testing machine, 600 kN', 84600, 1],
      ['Hydraulic wedge grips', 7150, 1],
      ['Extensometer, class 0.5', 3890, 1],
      ['Installation, calibration and operator training', 5200, 1],
    ],
    'The present machine is 27 years old. The manufacturer stopped support in 2022, and the last two calibrations were outside tolerance. Four courses and six funded projects use it.',
    () => ({
      delivery_location: 'Structures Laboratory, high bay',
      vendor_email: 'quotations.ostrander@example.org',
      fund_type: 'Capital project',
      cost_center: '20-4110-C07',
      quotations: 'testing-machine-three-quotations.pdf',
    }),
    [
      submit([8, '09:41']),
      ...decide('diane', [8, '14:20'], 'approve', {
        comment: 'First item in the equipment plan that the faculty approved in the spring.',
      }),
      claim('james', [6, '10:05']),
      say(
        'james',
        [6, '10:32'],
        'The three quotations differ in the grips. Are wedge grips required?',
        {
          about: 'lines',
        }
      ),
      say(
        'monica',
        [6, '11:15'],
        'Yes. The flat specimens of the steel projects slip in the manual grips. Hannah Brooks confirmed the size.',
        { reply: true }
      ),
      {
        do: 'complete',
        by: 'james',
        at: [5, '15:48'],
        outcome: 'approve',
        values: () => ({
          commodity_code: '1100 Laboratory equipment',
          procurement_note:
            'Ostrander is the lowest of three complete offers. The price is firm for 60 days.',
        }),
        comment: 'Evaluation is complete. The recommended offer is 6,300 below the second one.',
      },
      say(
        'angela',
        [3, '09:26'],
        '@Robert Lindqvist the total is above the limit of the Vice President, so this goes to Catherine after you.',
        { private: true }
      ),
    ]
  ),
  requisition(
    'monica',
    [6, '13:08'],
    'Portable ground penetrating radar',
    'Grantham Field Equipment',
    [
      ['Ground penetrating radar, dual frequency', 23800, 1],
      ['Survey cart', 1650, 1],
      ['Processing software, one user', 2400, 1],
    ],
    'Rental for the field course costs 4,900 a term. The purchase pays for itself in three years and is available to two research groups in the summer.',
    () => ({
      delivery_location: 'Whitlock Engineering Center, room 104',
      quotations: 'radar-quotations.pdf',
    }),
    [
      submit([6, '13:30']),
      ...decide('diane', [5, '08:55'], 'approve'),
      ...sendBack(
        'nadia',
        [3, '11:20'],
        'The second quotation is for a single-frequency unit, so the offers cannot be compared. Please obtain a quotation for the same specification.'
      ),
    ]
  ),
  requisition(
    'monica',
    [3, '10:18'],
    '24 student workstations for Whitlock 140',
    'Delmarch Computing',
    [
      ['Workstation, 64 GB memory', 2340, 24],
      ['Monitor, 27 inch', 268, 24],
    ],
    'The laboratory serves nine courses. The machines are six years old and cannot run the current version of the design software.',
    () => ({
      delivery_location: 'Whitlock Engineering Center, room 140',
      sourcing: 'University contract',
      quotations: 'delmarch-contract-price-sheet.pdf',
    }),
    [
      submit([3, '10:44']),
      say('diane', [3, '14:35'], 'Can the monitors stay? They were replaced two years ago.', {
        about: 'lines',
      }),
      say(
        'monica',
        [3, '15:02'],
        'Eleven of them can. The others have no connector for the new machines. I can reduce the quantity to 13.',
        { reply: true }
      ),
    ]
  ),
  requisition(
    'hannah',
    [5, '08:47'],
    'Emergency repair of the overhead crane',
    'Larkmoor Mechanical Services',
    [
      ['Hoist brake assembly', 5480, 1],
      ['Labor, certified crane technician, hour', 145, 16],
      ['Load test and certificate', 1250, 1],
    ],
    'The crane failed the monthly brake test. The high bay is closed for lifting, and two sponsored test programs have stopped.',
    () => ({
      delivery_location: 'Structures Laboratory, high bay',
      sourcing: 'Sole source',
      sole_source_reason:
        'Larkmoor holds the service certificate for this crane model in the region.',
      quotations: 'crane-repair-quotation.pdf',
    }),
    [
      submit([5, '08:58']),
      ...decide('diane', [5, '09:30'], 'approve', {
        comment: 'Urgent. Please give this priority.',
      }),
      claim('james', [5, '11:02']),
      {
        do: 'complete',
        by: 'james',
        at: [5, '13:25'],
        outcome: 'escalate',
        values: () => ({ commodity_code: '5100 Maintenance and repair' }),
        comment:
          'Below the limit, but the third repair of this crane in twelve months. Finance should decide between repair and replacement.',
      },
      say(
        'robert',
        [4, '09:14'],
        'What did the first two repairs cost, and what is the price of a new hoist?'
      ),
      say(
        'hannah',
        [4, '10:40'],
        'The two repairs were 3,100 and 4,650. A new hoist is about 41,000 with a delivery time of 14 weeks.',
        { reply: true }
      ),
    ]
  ),
  requisition(
    'wei',
    [9, '15:22'],
    'Laser displacement sensors for the Route 9 bridge',
    'Corvane Instruments',
    [
      ['Laser displacement sensor, 500 mm range', 2860, 6],
      ['Weatherproof enclosure', 340, 6],
    ],
    'Second phase of the monitoring award. The sensors measure deflection under traffic without contact.',
    () => ({
      delivery_location: 'Structures Laboratory, instrument room',
      fund_type: 'Sponsored project',
      cost_center: '20-4110-P26118',
      award_number: 'STP-26118',
      quotations: 'laser-sensor-quotations.pdf',
    }),
    [
      submit([9, '15:40']),
      ...decide('diane', [8, '09:05'], 'approve'),
      ...decide('nadia', [6, '14:10'], 'approve', {
        values: () => ({
          commodity_code: '1100 Laboratory equipment',
          procurement_note:
            'The award allows equipment above 5,000. The sponsor approval is on file.',
        }),
      }),
    ]
  ),
  requisition(
    'teresa',
    [4, '11:33'],
    'Replacement autosampler for the gas chromatograph',
    'Corvane Instruments',
    [
      ['Autosampler, 150 positions', 16900, 1],
      ['Installation', 1100, 1],
    ],
    'The present autosampler loses position and has stopped nine overnight sequences since the start of the term.',
    () => ({
      delivery_location: 'Garrison Hall of Chemistry, room 220',
      sourcing: 'Sole source',
      sole_source_reason:
        'Only the manufacturer of the chromatograph supplies a compatible autosampler.',
      quotations: 'autosampler-quotation.pdf',
    }),
    [
      submit([4, '11:50']),
      ...decide('marcus', [3, '08:40'], 'approve'),
      claim('james', [2, '10:15']),
      say(
        'james',
        [2, '10:41'],
        'The sole source form needs a statement from the manufacturer. Can you request it?',
        { about: 'sole_source_reason' }
      ),
      say(
        'teresa',
        [1, '09:50'],
        'Requested. Corvane promised the letter by the end of the week.',
        {
          reply: true,
        }
      ),
    ]
  ),
  requisition(
    'christopher',
    [2, '14:26'],
    'Power supplies for the senior design projects',
    'Cobham Electrical Wholesale',
    [['Programmable bench power supply', 418, 14]],
    'Fourteen project teams share five units this term.',
    () => ({
      delivery_location: 'Whitlock Engineering Center, room 042',
      vendor_status: 'Active vendor',
      quotations: 'cobham-power-supplies.pdf',
    }),
    [submit([2, '14:39']), ...decide('rajesh', [1, '08:52'], 'approve')]
  ),
  requisition(
    'owen',
    [18, '10:10'],
    'Privileged access platform, three years',
    'Quillhaven Software',
    [
      ['Privileged access platform, annual fee', 58200, 3],
      ['Implementation service, day', 1650, 22],
    ],
    'The external audit rated shared administrator passwords as a high finding. The deadline for the corrective action is the end of the fiscal year.',
    () => ({
      delivery_location: 'Administration Building, room B02',
      fund_type: 'Capital project',
      cost_center: '72-1500-C02',
      quotations: 'privileged-access-evaluation.pdf',
    }),
    [
      submit([18, '10:35']),
      ...decide('michael', [17, '09:20'], 'approve', {
        comment:
          'This closes audit finding 14. Four products were scored against the same criteria.',
      }),
      ...decide('james', [14, '13:15'], 'approve', {
        values: () => ({
          commodity_code: '2200 Software and subscriptions',
          procurement_note: 'Competitive evaluation with four offers. Payment is due yearly.',
        }),
      }),
      ...decide('robert', [12, '16:02'], 'approve_with_conditions', {
        values: financeSigned,
        comment:
          'Approved on condition that the second and third year depend on the availability of funds. The contract must say so.',
      }),
      say(
        'james',
        [10, '09:44'],
        'Quillhaven accepted the funding clause in writing. The letter is in the contract file.'
      ),
      voteFor(
        'information_security',
        'priya',
        [10, '14:12'],
        'The platform stays in our own data center, and its logs go to ours. No open points.'
      ),
      ...decide('catherine', [9, '11:28'], 'approve', {
        values: () => ({ executive_signature: markOf('catherine') }),
      }),
      ...decide('james', [8, '10:06'], 'issue', {
        values: (x) => ({ po_number: 'PO-48907', expected_delivery: x.date(14) }),
      }),
    ]
  ),
  requisition(
    'hannah',
    [9, '09:05'],
    'Wireless strain sensors for the footbridge',
    'Harrowgate Instruments',
    [
      ['Wireless strain sensor with mounting plate', 640, 48],
      ['Weatherproof gateway with mobile connection', 2950, 3],
      ['Installation on the bridge, day', 1480, 4],
    ],
    'The award pays for two years of measurements on the footbridge. The present cables have to be removed before the bridge is painted.',
    () => ({
      delivery_location: 'Structures Laboratory, high bay',
      fund_type: 'Sponsored project',
      cost_center: '20-4110-P26117',
      award_number: 'NIR-26117',
      quotations: 'strain-monitoring-three-quotations.pdf',
    }),
    [
      submit([9, '09:31']),
      ...decide('diane', [8, '11:05'], 'approve'),
      ...decide('nadia', [6, '09:24'], 'approve', {
        values: () => ({
          commodity_code: '1100 Laboratory equipment',
          procurement_note:
            'Three complete offers. Harrowgate is the only one with a mobile gateway.',
        }),
      }),
      ...decide('robert', [4, '10:18'], 'approve', { values: financeSigned }),
      voteFor(
        'sponsored_programs',
        'samuel',
        [3, '13:40'],
        'The equipment line of the award covers it, and the sponsor has agreed to the change of supplier.'
      ),
      voteFor(
        'installation',
        'gary',
        [2, '09:52'],
        'We close the bridge for two mornings. The crew needs the dates a week before.'
      ),
      say(
        'hannah',
        [1, '10:06'],
        '@Priya Natarajan the gateways send over the mobile network and never join the campus one. Is anything else open for you?'
      ),
    ]
  ),
  requisition(
    'sarah',
    [24, '10:40'],
    'Soil column array with automatic sampling',
    'Harrowgate Instruments',
    [
      ['Column stand with twelve columns', 9850, 1],
      ['Automatic sampler', 6420, 1],
    ],
    'Twelve columns at the same time replace the four that we fill by hand, so one test series takes a month and not three.',
    () => ({
      delivery_location: 'Whitlock Engineering Center, room 118',
      fund_type: 'Sponsored project',
      cost_center: '20-4110-P23840',
      award_number: 'NIR-23840',
      quotations: 'soil-column-quotations.pdf',
    }),
    [
      submit([24, '11:02']),
      ...decide('diane', [23, '15:10'], 'approve'),
      ...decide('peter', [22, '09:35'], 'approve', {
        values: () => ({ commodity_code: '1100 Laboratory equipment' }),
      }),
      ...decide('robert', [21, '14:22'], 'approve', { values: financeSigned }),
      voteFor(
        'installation',
        'denise',
        [20, '08:55'],
        'Water and drain are on that side of the room already.'
      ),
      voteFor(
        'sponsored_programs',
        'emily',
        [20, '13:18'],
        'The award ends in six weeks, and its terms allow no equipment in the last 90 days. The renewal can pay for it.',
        'reject'
      ),
    ]
  ),
  requisition(
    'amara',
    [10, '08:42'],
    'Glove box with solvent purification',
    'Ferndale Laboratory Systems',
    [
      ['Glove box, two stations', 31900, 1],
      ['Solvent purification unit', 11750, 1],
    ],
    'The new catalysts react with air. The group borrows a glove box from another university at present.',
    () => ({
      delivery_location: 'Garrison Hall of Chemistry, room 214',
      fund_type: 'Gift or endowment',
      quotations: 'glove-box-quotations.pdf',
    }),
    [
      submit([10, '09:10']),
      ...decide('marcus', [9, '10:25'], 'approve'),
      ...decide('nadia', [7, '14:02'], 'approve', {
        values: () => ({ commodity_code: '1100 Laboratory equipment' }),
      }),
      ...decide('robert', [5, '11:36'], 'approve', { values: financeSigned }),
      voteFor(
        'information_security',
        'michael',
        [4, '09:48'],
        'The control panel is not on any network. Nothing to add.'
      ),
      {
        do: 'send back',
        by: 'carlos',
        at: [2, '15:07'],
        to: 'request',
        comment:
          'The floor of room 214 does not carry 1,100 kilograms. Room 108 does, and it has the exhaust. Please talk to the department and change the location.',
      },
    ]
  ),
  requisition(
    'paul',
    [15, '13:47'],
    'Climate monitoring for the archive storage room',
    'Tavistock Archival Products',
    [
      ['Temperature and humidity logger', 285, 8],
      ['Gateway and one year of data service', 940, 1],
    ],
    'The donor agreement for the senator papers requires a record of the storage conditions.',
    () => ({
      delivery_location: 'Aldrich Hall, room 012',
      quotations: 'climate-loggers.pdf',
    }),
    [
      submit([15, '13:59']),
      ...decide('eleanor', [14, '10:30'], 'approve'),
      claim('peter', [13, '09:18']),
      {
        do: 'complete',
        by: 'peter',
        at: [13, '09:33'],
        outcome: 'approve',
        values: () => ({ commodity_code: '2100 Computer hardware' }),
      },
      {
        do: 'undo',
        by: 'peter',
        at: [13, '09:41'],
        reason: 'I chose the wrong commodity code.',
      },
      {
        do: 'complete',
        by: 'peter',
        at: [13, '09:52'],
        outcome: 'approve',
        values: () => ({ commodity_code: '1200 Laboratory supplies' }),
        comment: 'Commodity code corrected.',
      },
      ...decide('peter', [12, '14:05'], 'issue', {
        values: (x) => ({ po_number: 'PO-48861', expected_delivery: x.date(-3) }),
      }),
    ]
  ),
  requisition(
    'gary',
    [11, '07:58'],
    'Replacement chiller for the Main Library',
    'Larkmoor Mechanical Services',
    [
      ['Air-cooled chiller, 180 kW', 118400, 1],
      ['Removal of the old unit and crane service', 9750, 1],
      ['Commissioning', 4300, 1],
    ],
    'The compressor failed in the last heat period. A rental unit costs 5,200 a month until the replacement is in service.',
    () => ({
      delivery_location: 'Main Library, roof',
      fund_type: 'Capital project',
      cost_center: '75-2000-C11',
      quotations: 'chiller-three-quotations.pdf',
    }),
    [
      submit([11, '08:20']),
      ...decide('carlos', [11, '15:10'], 'approve'),
      ...decide('james', [8, '08:35'], 'approve', {
        values: () => ({
          commodity_code: '5100 Maintenance and repair',
          procurement_note: 'Lowest of three offers. Delivery time is nine weeks.',
        }),
      }),
      ...decide('robert', [6, '09:50'], 'approve', {
        values: financeSigned,
        comment: 'Funded from the deferred maintenance reserve.',
      }),
      say(
        'catherine',
        [2, '16:20'],
        'Can we stop the rental payments earlier if the vendor delivers to the loading dock first?'
      ),
      say(
        'gary',
        [1, '08:15'],
        'No. The rental unit must stay until commissioning is complete. The vendor offered two weeks of overlap at no charge.',
        { reply: true }
      ),
    ]
  ),
  requisition(
    'alicia',
    [7, '09:55'],
    'Advertising package for hard-to-fill positions',
    'Lysander Data Services',
    [['Job advertising, national package, quarter', 6900, 1]],
    'Seven positions have been open for more than 120 days.',
    () => ({
      delivery_location: 'Electronic delivery',
      vendor_status: 'Active vendor',
      quotations: 'advertising-package.pdf',
    }),
    [
      submit([7, '10:12']),
      ...decide('patricia', [7, '15:44'], 'approve'),
      {
        do: 'cancel',
        by: 'angela',
        at: [5, '09:08'],
        reason:
          'The consortium agreement that starts on the first of the month includes the same package. Patricia Nolan agrees.',
      },
    ]
  ),
  requisition(
    'denise',
    [22, '11:05'],
    'Snow removal equipment for the north campus',
    'Pallister Machine Works',
    [
      ['Snow plow attachment', 6240, 2],
      ['Salt spreader', 3180, 2],
    ],
    'The contractor for the north campus ends the service this season. Two University vehicles take over the route.',
    () => ({
      delivery_location: 'Central Receiving, yard',
      quotations: 'snow-equipment-quotations.pdf',
    }),
    [
      submit([22, '11:18']),
      ...decide('carlos', [21, '08:30'], 'approve'),
      claim('nadia', [20, '10:25']),
      {
        do: 'take over',
        by: 'james',
        at: [16, '09:10'],
        reason:
          'Nadia Rahman is on the contract evaluation panel until Friday. The season starts in three weeks.',
      },
      {
        do: 'complete',
        by: 'james',
        at: [16, '11:42'],
        outcome: 'approve',
        values: () => ({ commodity_code: '5100 Maintenance and repair' }),
      },
      ...decide('robert', [15, '10:20'], 'approve', { values: financeSigned }),
      ...decide('james', [14, '09:15'], 'issue', {
        values: (x) => ({ po_number: 'PO-48874', expected_delivery: x.date(-4) }),
      }),
    ]
  ),
  {
    name: 'draft: chairs for the student lounge',
    flow: 'purchase',
    by: 'monica',
    at: [1, '15:36'],
    values: (x) => ({
      title: 'Seating for the graduate student lounge',
      department: 'Civil Engineering',
      needed_by: x.date(35),
      vendor_name: 'Norvale Office Interiors',
      total: null,
      fund_type: null,
      sourcing: null,
    }),
    acts: [
      {
        do: 'edit',
        at: [1, '15:52'],
        values: () => ({
          delivery_location: 'Whitlock Engineering Center, room 330',
          business_purpose: 'The graduate student council asked for seating for 20 people.',
        }),
      },
    ],
  },
]

const travel: readonly Story[] = [
  {
    name: 'returned to the traveller',
    flow: 'travel',
    by: 'monica',
    at: [5, '14:03'],
    values: (x) => ({
      trip: 'College business officers meeting',
      department: 'Civil Engineering',
      destination: 'Lakemont',
      region: 'Domestic',
      departs: x.date(24),
      returns: x.date(27),
      purpose: 'Sessions on indirect cost recovery and a workshop on sponsored project closeout.',
      airfare: 465,
      lodging: 876,
      meals: 272,
      registration: 640,
      total: 2253,
      payment: 'University travel card',
      fund_type: 'Department operating budget',
      cost_center: '20-4110',
      itinerary: 'business-officers-agenda.pdf',
    }),
    acts: [
      submit([5, '14:16']),
      ...sendBack(
        'diane',
        [3, '16:05'],
        'The hotel is 292 a night. The conference block is 189 until Friday. Please change the booking and the estimate.'
      ),
    ],
  },
  {
    name: 'the first visit to a partner abroad',
    flow: 'travel',
    by: 'sarah',
    at: [4, '09:29'],
    values: (x) => ({
      trip: 'Joint field campaign on coastal erosion',
      department: 'Civil Engineering',
      destination: 'Aarhus',
      region: 'International',
      country: 'Denmark',
      departs: x.date(32),
      returns: x.date(41),
      purpose:
        'Ten days of measurements with the partner institute. The award names this campaign as a milestone for the first year.',
      carries_equipment: 'yes',
      emergency_contact: 'University travel assistance line',
      emergency_phone: '+1 555 010 0143',
      airfare: 1140,
      lodging: 1530,
      meals: 890,
      registration: 0,
      total: 3560,
      payment: 'University travel card',
      fund_type: 'Sponsored project',
      cost_center: '20-4110-P24407',
      itinerary: 'aarhus-campaign-itinerary.pdf',
    }),
    acts: [
      submit([4, '09:52']),
      say('diane', [3, '10:11'], 'Who teaches the soil mechanics section in the second week?', {
        about: 'returns',
      }),
      say(
        'sarah',
        [3, '11:36'],
        'Wei Zhang takes both lectures. The laboratory session moves to the following week.',
        {
          reply: true,
        }
      ),
    ],
  },
  {
    name: 'the president has no manager',
    flow: 'travel',
    by: 'margaret',
    at: [2, '08:22'],
    values: (x) => ({
      trip: 'Council of public university presidents',
      department: 'Legal Affairs',
      destination: 'Fairmont',
      region: 'Domestic',
      departs: x.date(16),
      returns: x.date(18),
      purpose: 'Autumn session of the council and a meeting with the state delegation.',
      airfare: 520,
      lodging: 410,
      meals: 204,
      registration: 350,
      total: 1484,
      payment: 'University travel card',
      fund_type: 'Department operating budget',
      cost_center: '73-1000',
    }),
    acts: [submit([2, '08:31'])],
  },
  {
    name: 'changed after the approval',
    flow: 'travel',
    by: 'rajesh',
    at: [9, '10:26'],
    values: (x) => ({
      trip: 'Technical exchange on high-voltage converters',
      department: 'Electrical Engineering',
      destination: 'Osaka',
      region: 'International',
      country: 'Japan',
      departs: x.date(28),
      returns: x.date(34),
      purpose:
        'Laboratory visits with two industrial partners and a seminar at the host university.',
      carries_equipment: 'yes',
      emergency_contact: 'University travel assistance line',
      airfare: 1860,
      lodging: 1380,
      meals: 620,
      registration: 0,
      total: 3860,
      payment: 'University travel card',
      fund_type: 'Gift or endowment',
      cost_center: '20-4120-G15',
      itinerary: 'osaka-itinerary.pdf',
    }),
    acts: [
      submit([9, '10:45']),
      ...decide('william', [8, '09:12'], 'approve', {
        values: () => ({ coverage: 'Christopher Dunn for administrative matters' }),
      }),
      ...sendBack(
        'julia',
        [7, '14:32'],
        'The converter prototype needs an export classification before it travels. Please list the equipment with serial numbers.'
      ),
      submit([5, '09:03'], () => ({
        purpose:
          'Laboratory visits with two industrial partners and a seminar at the host university. The prototype stays on campus. Only a laptop without controlled data travels.',
        carries_equipment: 'no',
      })),
      ...decide('william', [4, '15:20'], 'approve', {
        values: () => ({ coverage: 'Christopher Dunn for administrative matters' }),
      }),
      claim('julia', [2, '09:40']),
    ],
  },
  {
    name: 'a short course',
    flow: 'travel',
    by: 'paul',
    at: [14, '10:36'],
    values: (x) => ({
      trip: 'Digital collections training',
      department: 'History',
      destination: 'Granger',
      region: 'In state',
      departs: x.date(-6),
      returns: x.date(-5),
      purpose: 'Cataloging standard for the digitized newspaper collection.',
      airfare: 85,
      lodging: 118,
      meals: 92,
      registration: 310,
      total: 605,
      payment: 'University travel card',
      fund_type: 'Department operating budget',
      cost_center: '30-5340',
    }),
    acts: [
      submit([14, '10:49']),
      ...decide('eleanor', [13, '11:15'], 'approve', {
        comment: 'The library covers the course material.',
      }),
    ],
  },
  {
    // Eleanor has been away for two workdays, so Diane approves it with what her agent prepared (AS-8, AG-4).
    name: 'approved by the stand-in',
    flow: 'travel',
    by: 'gregory',
    at: [3, '14:18'],
    values: (x) => ({
      trip: 'Records search at the county archive',
      department: 'History',
      destination: 'Millbrook',
      region: 'In state',
      departs: x.date(9),
      returns: x.date(10),
      purpose: 'Two days with the land records that the river towns chapter needs.',
      airfare: 0,
      lodging: 118,
      meals: 92,
      registration: 0,
      total: 210,
      payment: 'Reimbursement',
      fund_type: 'Department operating budget',
      cost_center: '30-5340',
      itinerary: 'county-archive-itinerary.pdf',
    }),
    acts: [
      submit([3, '14:31']),
      ...decide('eleanor', [1, '10:42'], 'approve', {
        values: () => ({ coverage: 'Paul Jankowski for the seminar room' }),
      }),
    ],
  },
  {
    name: 'approved and finished',
    flow: 'travel',
    by: 'samuel',
    at: [12, '13:05'],
    values: (x) => ({
      trip: 'Site visit at a subaward partner',
      department: 'Research Administration',
      destination: 'Ellisville',
      region: 'Domestic',
      departs: x.date(-2),
      returns: x.date(-1),
      purpose:
        'Annual monitoring visit that the uniform guidance requires for high-risk subawards.',
      airfare: 418,
      lodging: 158,
      meals: 136,
      registration: 0,
      total: 712,
      payment: 'Reimbursement',
      fund_type: 'Department operating budget',
      cost_center: '45-1300',
    }),
    acts: [
      submit([12, '13:14']),
      ...decide('helen', [11, '08:48'], 'approve', {
        values: () => ({ coverage: 'Emily Vasquez' }),
        comment: 'Please bring the timesheets of the last two quarters for the file.',
      }),
    ],
  },
  {
    name: 'refused by accounts payable',
    flow: 'travel',
    by: 'christopher',
    at: [21, '09:23'],
    values: (x) => ({
      trip: 'Trade fair for laboratory electronics',
      department: 'Electrical Engineering',
      destination: 'Port Alden',
      region: 'Domestic',
      departs: x.date(6),
      returns: x.date(10),
      purpose: 'Meet suppliers and compare instruments for the renewal of the circuits laboratory.',
      airfare: 510,
      lodging: 1260,
      meals: 340,
      registration: 890,
      total: 3000,
      payment: 'University travel card',
      fund_type: 'Department operating budget',
      cost_center: '20-4120',
      itinerary: 'trade-fair-agenda.pdf',
    }),
    acts: [
      submit([21, '09:40']),
      ...decide('rajesh', [20, '14:18'], 'approve', {
        values: () => ({ coverage: 'Teaching assistants of the circuits laboratory' }),
      }),
      ...decide('susan', [17, '10:47'], 'reject', {
        values: () => ({ approved_amount: 0 }),
        comment:
          'Rejected. The travel policy does not cover trade fairs from the operating budget. Two of the suppliers visit the campus next month at no cost.',
      }),
    ],
  },
  {
    name: 'reopened after a withdrawal',
    flow: 'travel',
    by: 'gregory',
    at: [6, '11:44'],
    values: (x) => ({
      trip: 'Interviews with former mill workers',
      department: 'History',
      destination: 'Carrow Falls',
      region: 'In state',
      departs: x.date(11),
      returns: x.date(13),
      purpose:
        'Six recorded interviews for the oral history project. All participants signed the consent form.',
      airfare: 165,
      lodging: 236,
      meals: 138,
      registration: 0,
      total: 539,
      payment: 'Reimbursement',
      fund_type: 'Gift or endowment',
      cost_center: '30-5340-G02',
    }),
    acts: [
      submit([6, '11:52']),
      {
        do: 'withdraw',
        at: [5, '10:07'],
        reason: 'Two of the participants are ill. I am looking for new dates.',
      },
      { do: 'reopen', at: [5, '16:21'] },
      say(
        'gregory',
        [5, '16:28'],
        'Both participants can attend after all. The dates remain as submitted.'
      ),
    ],
  },
]

const contracts: readonly Story[] = [
  {
    name: 'learning platform',
    flow: 'contract',
    by: 'steven',
    at: [16, '09:35'],
    values: (x) => ({
      agreement_title: 'Learning management system, five-year renewal',
      counterparty: 'Everside Learning Analytics',
      department: 'Registrar',
      agreement_type: 'Amendment or renewal',
      value: 1240000,
      term_start: x.date(48),
      term_end: x.date(48 + 1250),
      auto_renewal: 'yes',
      notice_days: 180,
      shares_data: 'yes',
      paper: 'Counterparty',
      known_issues:
        'The renewal adds an analytics module that profiles students. The price increases by 4 percent each year. The exit clause does not name a data format.',
      draft: 'learning-system-renewal-draft.pdf',
      contract_manager: x.id('barbara'),
    }),
    acts: [
      submit([16, '10:02']),
      ...decide('barbara', [15, '08:50'], 'approve', {
        comment: 'The service must not lapse during the registration period.',
      }),
      claim('caroline', [14, '13:22']),
      say(
        'caroline',
        [12, '10:14'],
        'The profiling clause conflicts with the student privacy policy. Is the analytics module needed at all?',
        { about: 'known_issues' }
      ),
      say(
        'steven',
        [12, '14:55'],
        'No. The advisors use their own dashboard. The vendor can remove the module, and the yearly fee falls by 31,000.',
        { reply: true }
      ),
      {
        do: 'complete',
        by: 'caroline',
        at: [9, '15:30'],
        outcome: 'approve_with_conditions',
        values: () => ({
          legal_risk: 'Moderate',
          legal_summary:
            'The analytics module is removed. The exit clause now requires an export in an open format within 30 days. The liability cap is twice the yearly fee.',
          reviewed_draft: 'learning-system-renewal-reviewed.pdf',
        }),
        comment:
          'Approved on condition that the counterparty signs the revised data protection schedule.',
      },
      ...decide('priya', [6, '10:36'], 'approve', {
        values: () => ({
          data_terms: true,
          security_findings:
            'The current audit report has no open exceptions. Student data stay in the country and are encrypted with keys that the University controls.',
        }),
        minutes: 48,
      }),
      vote(
        'robert',
        [5, '09:22'],
        'The yearly increase is within the forecast. I support the renewal.'
      ),
      vote(
        'angela',
        [3, '14:40'],
        'The price was tested against two peer institutions and is 6 percent lower.'
      ),
      say(
        'angela',
        [2, '11:18'],
        '@Michael Tanaka the present term ends in seven weeks. Can you decide before the committee meets on Thursday?',
        { private: true }
      ),
    ],
  },
  {
    name: 'waits for the signature of the director',
    flow: 'contract',
    by: 'monica',
    at: [13, '10:51'],
    values: (x) => ({
      agreement_title: 'Joint use of the materials testing facility',
      counterparty: 'Yardley Materials Testing',
      department: 'Civil Engineering',
      agreement_type: 'Services agreement',
      value: 64800,
      term_start: x.date(22),
      term_end: x.date(22 + 500),
      auto_renewal: 'no',
      shares_data: 'no',
      paper: 'University',
      known_issues:
        'The facility asks for 48 hours of notice before each visit. Insurance follows the University standard.',
      draft: 'testing-facility-agreement.pdf',
      contract_manager: x.id('hannah'),
    }),
    acts: [
      submit([13, '11:07']),
      ...decide('diane', [12, '09:16'], 'approve'),
      ...decide('joel', [6, '13:48'], 'approve', {
        values: () => ({
          legal_risk: 'Low',
          legal_summary:
            'University template without changes to the liability and insurance clauses.',
          reviewed_draft: 'testing-facility-agreement-final.pdf',
        }),
        comment: 'Ready for signature.',
      }),
      say(
        'monica',
        [2, '09:58'],
        '@Robert Lindqvist the first tests are planned for the start of the term. A signature this week would keep the schedule.'
      ),
    ],
  },
  {
    name: 'refused by legal affairs',
    flow: 'contract',
    by: 'christopher',
    at: [27, '14:12'],
    values: (x) => ({
      agreement_title: 'Collaboration with a converter manufacturer',
      counterparty: 'Wexcombe Electronics',
      department: 'Electrical Engineering',
      agreement_type: 'Affiliation agreement',
      value: 90000,
      term_start: x.date(-5),
      term_end: x.date(495),
      auto_renewal: 'no',
      shares_data: 'yes',
      paper: 'Counterparty',
      known_issues: 'The counterparty owns all results and may delay publications by 18 months.',
      draft: 'collaboration-draft.pdf',
    }),
    acts: [
      submit([27, '14:25']),
      ...decide('rajesh', [26, '10:33'], 'approve'),
      claim('joel', [24, '09:45']),
      {
        do: 'complete',
        by: 'joel',
        at: [21, '15:16'],
        outcome: 'reject',
        values: () => ({
          legal_risk: 'High',
          legal_summary:
            'Ownership of results and an 18-month publication delay conflict with two University policies.',
        }),
        comment:
          'Rejected. The University cannot accept a publication delay of more than 90 days. The counterparty declined to negotiate. Use the University collaboration template for a new request.',
      },
    ],
  },
]

const accessRequests: readonly Story[] = [
  {
    name: 'privileged access for the payroll upgrade',
    flow: 'access',
    by: 'kevin',
    at: [5, '09:18'],
    values: (x) => ({
      summary: 'Payroll upgrade, temporary administrator',
      access_for: x.id('kevin'),
      department: 'Human Resources',
      system: 'Human resources system',
      access_level: 'Administrator',
      data_owner: x.id('patricia'),
      business_need:
        'Test of the payroll rules in the new release. The vendor needs a University administrator for the six weeks of parallel operation.',
      classification: 'Restricted',
      duration: 'Temporary',
      expires_on: x.date(35),
      training_complete: true,
    }),
    acts: [
      submit([5, '09:31']),
      ...decide('patricia', [4, '08:44'], 'approve'),
      ...decide('patricia', [4, '08:59'], 'approve', {
        comment: 'As data owner I agree, for the period of the upgrade only.',
      }),
      claim('priya', [3, '10:20']),
      say(
        'priya',
        [3, '10:52'],
        'Does the test need real salary data, or is the masked copy sufficient?',
        { about: 'business_need' }
      ),
      say(
        'kevin',
        [3, '13:37'],
        'The masked copy works for the first four weeks. The comparison with the live payroll needs real data.',
        { reply: true }
      ),
      say(
        'priya',
        [2, '09:05'],
        '@Michael Tanaka I plan to approve the masked environment now and the live environment in a second step. Do you agree?',
        { private: true }
      ),
    ],
  },
  {
    name: 'the administrator asks too',
    flow: 'access',
    by: 'eric',
    at: [2, '13:12'],
    values: (x) => ({
      summary: 'Position records, read only',
      access_for: x.id('eric'),
      department: 'Enterprise Applications',
      system: 'Human resources system',
      access_level: 'Read only',
      data_owner: x.id('patricia'),
      business_need:
        'The position request form will show the current incumbent. The connector reads four fields and no salary data.',
      classification: 'Confidential',
      duration: 'Permanent',
      training_complete: true,
    }),
    acts: [
      submit([2, '13:24']),
      say(
        'laura',
        [1, '15:20'],
        '@Eric Halvorsen please name the four fields, so that I can check them against the data agreement.'
      ),
    ],
  },
  {
    name: 'escalated to the CISO',
    flow: 'access',
    by: 'samuel',
    at: [7, '13:26'],
    values: (x) => ({
      summary: 'Bulk export of award data for an external evaluator',
      access_for: x.id('samuel'),
      department: 'Research Administration',
      system: 'Data warehouse',
      access_level: 'Standard user',
      data_owner: x.id('helen'),
      business_need:
        'The sponsor engaged an evaluator who needs five years of award and effort data.',
      classification: 'Confidential',
      duration: 'Temporary',
      expires_on: x.date(20),
      training_complete: true,
    }),
    acts: [
      submit([7, '13:40']),
      ...decide('helen', [6, '09:15'], 'approve'),
      ...decide('helen', [6, '09:32'], 'approve', {
        comment: 'The evaluator signed the confidentiality agreement of the sponsor.',
      }),
      claim('priya', [5, '14:08']),
      {
        do: 'complete',
        by: 'priya',
        at: [4, '10:44'],
        outcome: 'escalate',
        values: () => ({
          least_privilege: 'Reduced access recommended',
          security_note: 'The export contains effort data of 1,900 named employees.',
        }),
        comment:
          'The data leave the University. I recommend a pseudonymized file. The decision on a release of named data belongs to the CISO.',
      },
    ],
  },
  {
    name: 'waits for the account',
    flow: 'access',
    by: 'monica',
    at: [6, '08:36'],
    values: (x) => ({
      summary: 'Grade entry for the new course coordinator',
      access_for: x.id('sarah'),
      department: 'Civil Engineering',
      system: 'Student information system',
      access_level: 'Standard user',
      data_owner: x.id('barbara'),
      business_need:
        'Sarah Lindholm coordinates three sections from this term and submits the final grades.',
      classification: 'Confidential',
      duration: 'Permanent',
      training_complete: true,
    }),
    acts: [
      submit([6, '08:49']),
      ...decide('diane', [6, '14:02'], 'approve'),
      ...decide('barbara', [5, '10:27'], 'approve'),
      ...decide('priya', [2, '10:12'], 'approve', {
        values: () => ({ least_privilege: 'Access level is appropriate' }),
        comment: 'Limited to the sections of the coordinator.',
      }),
      claim('eric', [2, '13:19']),
      say(
        'eric',
        [1, '10:45'],
        'The role is ready. The account is created after the nightly synchronization, and I will confirm tomorrow.'
      ),
    ],
  },
  {
    name: 'an answer changed after an agent read it',
    flow: 'access',
    by: 'susan',
    at: [6, '10:05'],
    values: (x) => ({
      summary: 'Invoice matching while a colleague is on leave',
      access_for: x.id('susan'),
      department: 'Accounts Payable',
      system: 'Financial system',
      access_level: 'Standard user',
      data_owner: x.id('robert'),
      business_need: 'I match the invoices of the freight carriers until my colleague returns.',
      classification: 'Internal',
      duration: 'Temporary',
      expires_on: x.date(150),
      training_complete: true,
    }),
    acts: [
      submit([6, '10:14']),
      ...decide('thomas', [6, '14:20'], 'approve'),
      ...decide('robert', [5, '09:40'], 'approve'),
      { do: 'prepare', by: 'priya', at: [5, '16:50'] },
      ...sendBack(
        'michael',
        [4, '11:05'],
        'The end date is long after the leave. Give the last day that you need it.'
      ),
      submit([4, '13:32'], (x) => ({ expires_on: x.date(30) })),
      ...decide('thomas', [4, '15:10'], 'approve'),
      ...decide('robert', [3, '10:22'], 'approve'),
    ],
  },
  {
    name: 'reassigned while a colleague is away',
    flow: 'access',
    by: 'grace',
    at: [8, '11:29'],
    values: (x) => ({
      summary: 'Bank detail approval role for vendor records',
      access_for: x.id('grace'),
      department: 'Accounts Payable',
      system: 'Financial system',
      access_level: 'Standard user',
      data_owner: x.id('robert'),
      business_need:
        'A second person must approve each change of bank details. The role is separate from the one that enters them.',
      classification: 'Restricted',
      duration: 'Permanent',
      training_complete: true,
    }),
    acts: [
      submit([8, '11:43']),
      ...decide('thomas', [7, '09:09'], 'approve'),
      ...decide('robert', [6, '16:14'], 'approve', {
        comment: 'This implements the recommendation of the fraud risk review.',
      }),
      {
        do: 'reassign',
        by: 'michael',
        to: 'priya',
        at: [4, '08:33'],
        reason:
          'Priya Natarajan reviewed the separation of duties in the financial system last month.',
      },
    ],
  },
]

const vendors: readonly Story[] = [
  {
    name: 'survey platform',
    flow: 'vendor',
    by: 'teresa',
    at: [9, '10:48'],
    values: () => ({
      legal_name: 'Fieldstone Survey Technologies',
      trading_name: 'Fieldstone',
      vendor_type: 'Corporation',
      registered_address: '1420 Harbor Boulevard, Port Alden',
      country: 'United States',
      contact_name: 'Leonora Blythe',
      contact_email: 'contracts.fieldstone@example.org',
      contact_phone: '+1 555 010 0167',
      department: 'Chemistry',
      services:
        'Course evaluation surveys for 40 sections and storage of the responses for five years.',
      annual_spend: 24600,
      handles_data: 'yes',
      data_types: ['Student records', 'Employee records'],
      tax_form: 'fieldstone-tax-form.pdf',
      insurance_certificate: 'fieldstone-insurance.pdf',
      security_questionnaire: 'fieldstone-questionnaire.pdf',
    }),
    acts: [
      submit([9, '11:10']),
      ...decide('susan', [7, '13:20'], 'approve', {
        values: () => ({
          tax_form_verified: true,
          sanctions_result: 'Possible match, cleared',
          duplicate_check: 'No duplicate',
        }),
        comment:
          'The screening listed a company with a similar name. The registration numbers differ.',
      }),
      claim('priya', [5, '09:33']),
      say(
        'priya',
        [5, '10:09'],
        'The questionnaire says that support staff outside the country can read responses. Can the vendor restrict this?',
        { about: 'security_questionnaire' }
      ),
      say(
        'teresa',
        [3, '14:47'],
        'The vendor offers a restricted support plan at no charge. I asked for a written confirmation.',
        { reply: true }
      ),
    ],
  },
  {
    name: 'refused after the screening',
    flow: 'vendor',
    by: 'gary',
    at: [19, '08:19'],
    values: () => ({
      legal_name: 'Summit Grade Paving',
      vendor_type: 'Sole proprietor',
      registered_address: '7 Gravel Pit Road, Carrow Falls',
      country: 'United States',
      contact_name: 'Wendell Marsh',
      contact_email: 'office.summitgrade@example.org',
      department: 'Facilities Services',
      services: 'Repair of parking areas and access roads.',
      annual_spend: 85000,
      handles_data: 'no',
      tax_form: 'summit-grade-tax-form.pdf',
    }),
    acts: [
      submit([19, '08:32']),
      claim('grace', [17, '10:16']),
      {
        do: 'complete',
        by: 'grace',
        at: [16, '14:29'],
        outcome: 'reject',
        values: () => ({
          tax_form_verified: true,
          sanctions_result: 'Match',
          duplicate_check: 'No duplicate',
        }),
        comment:
          'Rejected. The owner is on the state debarment list until next year. The University cannot award work to this company.',
      },
    ],
  },
  {
    name: 'activated',
    flow: 'vendor',
    by: 'denise',
    at: [14, '09:07'],
    values: () => ({
      legal_name: 'Ironbridge Fire Protection',
      vendor_type: 'Corporation',
      registered_address: '88 Depot Street, Granger',
      country: 'United States',
      contact_name: 'Rosa Lindell',
      contact_email: 'service.ironbridge@example.org',
      contact_phone: '+1 555 010 0128',
      department: 'Facilities Services',
      services: 'Yearly inspection of sprinklers and fire alarms in 31 buildings.',
      annual_spend: 47200,
      handles_data: 'no',
      tax_form: 'ironbridge-tax-form.pdf',
      insurance_certificate: 'ironbridge-insurance.pdf',
    }),
    acts: [
      submit([14, '09:20']),
      ...decide('susan', [12, '11:11'], 'approve', {
        values: () => ({
          tax_form_verified: true,
          sanctions_result: 'No match',
          duplicate_check: 'No duplicate',
        }),
      }),
      ...decide('grace', [11, '15:03'], 'activate', {
        values: () => ({ vendor_number: 'V-20871', payment_terms: 'Net 30', bank_verified: true }),
        comment: 'Bank details verified with the contact person at the number on the tax form.',
      }),
    ],
  },
]

const positions: readonly Story[] = [
  {
    name: 'faculty position before the committee',
    flow: 'position',
    by: 'monica',
    at: [17, '09:44'],
    values: (x) => ({
      position_title: 'Assistant Professor, Resilient Infrastructure',
      department: 'Civil Engineering',
      employee_group: 'Faculty',
      request_type: 'Replacement',
      incumbent: 'Retirement at the end of the last academic year',
      fte: 1,
      start_date: x.date(170),
      salary_minimum: 96000,
      salary_maximum: 112000,
      fund_type: 'Department operating budget',
      cost_center: '20-4110',
      justification:
        'The department has 41 students for each faculty member, and the accreditation report asks for a plan. The position covers two required courses that temporary staff teach now.',
      hiring_manager: x.id('diane'),
      position_description: 'resilient-infrastructure-position.pdf',
    }),
    acts: [
      submit([17, '10:08']),
      ...decide('diane', [16, '14:35'], 'approve'),
      ...decide('william', [13, '09:02'], 'approve', {
        comment: 'First priority of the college for this hiring cycle.',
      }),
      ...decide('rebecca', [8, '11:40'], 'approve', {
        values: () => ({
          pay_grade: 'F2',
          hr_note: 'The range is at the median of the survey for public universities of this size.',
        }),
      }),
      vote(
        'patricia',
        [6, '10:25'],
        'The classification is confirmed and the search can start this month.'
      ),
      vote('daniel', [4, '13:52'], 'Consistent with the academic plan. I approve the position.'),
      say(
        'daniel',
        [2, '15:10'],
        '@Robert Lindqvist does the retirement release the full salary line, or only the base?',
        { private: true }
      ),
    ],
  },
  {
    name: 'waits for the dean',
    flow: 'position',
    by: 'hannah',
    at: [6, '10:59'],
    values: (x) => ({
      position_title: 'Research Technician, Bridge Monitoring',
      department: 'Civil Engineering',
      employee_group: 'Research staff',
      request_type: 'New position',
      fte: 0.8,
      start_date: x.date(45),
      end_date: x.date(545),
      salary_minimum: 48500,
      salary_maximum: 56000,
      fund_type: 'Sponsored project',
      cost_center: '20-4110-P26118',
      justification:
        'The award funds a technician for two years to maintain 120 sensors at three sites.',
      hiring_manager: x.id('wei'),
      position_description: 'research-technician-description.pdf',
    }),
    acts: [
      submit([6, '11:16']),
      ...decide('diane', [5, '13:08'], 'approve', {
        comment: 'The award budget includes this position. No University funds are committed.',
      }),
    ],
  },
]

const proposals: readonly Story[] = [
  {
    // The signature of the dean stands over a budget that changed after it.
    name: 'changed after the dean signed',
    flow: 'proposal',
    by: 'wei',
    at: [10, '09:01'],
    values: (x) => ({
      proposal_title: 'Digital twins for aging highway bridges',
      department: 'Civil Engineering',
      investigator: x.id('wei'),
      co_investigators: [
        { name: 'Rajesh Iyer', department: 'Electrical Engineering', effort: '10 percent' },
        { name: 'Sarah Lindholm', department: 'Civil Engineering', effort: '15 percent' },
      ],
      sponsor: 'National Infrastructure Research Fund',
      proposal_type: 'New',
      sponsor_deadline: x.date(9),
      period_start: x.date(130),
      period_end: x.date(880),
      direct_costs: 612000,
      indirect_rate: 54.5,
      total: 945540,
      cost_share: 'no',
      needs_compliance: 'no',
      narrative: 'digital-twins-narrative.pdf',
      budget_file: 'digital-twins-budget.pdf',
    }),
    acts: [
      submit([10, '09:28']),
      ...decide('diane', [9, '10:50'], 'approve'),
      ...decide('william', [8, '13:35'], 'approve', {
        values: () => ({ dean_of_engineering_signature: markOf('william') }),
      }),
      ...sendBack(
        'samuel',
        [6, '09:27'],
        'The sponsor caps equipment at 15 percent of direct costs, and the budget has 22 percent. Please revise the equipment line and the total.'
      ),
      submit([4, '11:02'], () => ({
        direct_costs: 566000,
        total: 874470,
        budget_file: 'digital-twins-budget-revised.pdf',
      })),
      ...decide('diane', [3, '08:41'], 'approve', {
        comment: 'The revised budget keeps both graduate students.',
      }),
    ],
  },
  {
    name: 'deadline this week',
    flow: 'proposal',
    by: 'teresa',
    at: [7, '08:53'],
    values: (x) => ({
      proposal_title: 'Nutrient recovery from wastewater',
      department: 'Chemistry',
      investigator: x.id('amara'),
      sponsor: 'National Water Safety Agency',
      proposal_type: 'New',
      sponsor_deadline: x.date(3),
      period_start: x.date(110),
      period_end: x.date(860),
      direct_costs: 386000,
      indirect_rate: 54.5,
      total: 596370,
      cost_share: 'yes',
      cost_share_amount: 42000,
      needs_compliance: 'yes',
      regulated_activities: ['Hazardous materials'],
      narrative: 'nutrient-recovery-narrative.pdf',
      budget_file: 'nutrient-recovery-budget.pdf',
    }),
    acts: [
      submit([7, '09:16']),
      ...decide('marcus', [7, '13:44'], 'approve', {
        comment: 'The department covers the cost sharing from the laboratory fund.',
      }),
      ...decide('vivian', [5, '10:39'], 'approve', {
        values: () => ({ dean_of_arts_and_sciences_signature: markOf('vivian') }),
      }),
      ...decide('julia', [3, '15:21'], 'approve', {
        values: () => ({ protocols_verified: true, protocol_numbers: 'HM-0418' }),
      }),
      claim('emily', [2, '08:57']),
      say(
        'emily',
        [2, '10:13'],
        'The agency requires a letter for the cost sharing, signed by the department. The deadline is Friday at five.',
        { about: 'cost_share_amount' }
      ),
      say(
        'teresa',
        [1, '11:29'],
        'Marcus Delacroix signs the letter this afternoon. I upload it at once.',
        {
          reply: true,
        }
      ),
    ],
  },
  {
    name: 'submitted',
    flow: 'proposal',
    by: 'emily',
    at: [24, '10:04'],
    values: (x) => ({
      proposal_title: 'Research administration fellowship program',
      department: 'Research Administration',
      investigator: x.id('helen'),
      sponsor: 'State Higher Education Agency',
      proposal_type: 'New',
      sponsor_deadline: x.date(-14),
      period_start: x.date(60),
      period_end: x.date(560),
      direct_costs: 142000,
      indirect_rate: 10,
      total: 156200,
      cost_share: 'no',
      needs_compliance: 'no',
      narrative: 'fellowship-narrative.pdf',
      budget_file: 'fellowship-budget.pdf',
    }),
    acts: [
      submit([24, '10:22']),
      ...decide('helen', [23, '09:38'], 'approve'),
      ...decide('samuel', [21, '13:57'], 'approve', {
        values: () => ({
          budget_checked: true,
          guidelines_checked: true,
          review_note:
            'The agency limits indirect costs to 10 percent. The difference is recorded as unrecovered cost.',
        }),
      }),
      ...decide('samuel', [19, '15:46'], 'submit', {
        values: (x) => ({ sponsor_reference: 'SHEA-2291', submitted_on: x.date(-19) }),
      }),
    ],
  },
]

const disclosures: readonly Story[] = [
  {
    name: 'management plan',
    flow: 'disclosure',
    by: 'wei',
    at: [25, '14:31'],
    values: () => ({
      subject: 'Founder of a company for bridge sensor software',
      department: 'Civil Engineering',
      disclosure_type: 'New interest',
      has_interest: 'yes',
      interests: [
        {
          organization: 'Spanwise Analytics',
          relationship: 'Founder, 40 percent equity',
          yearly_value: 24000,
        },
      ],
      relationship: ['Equity ownership', 'Intellectual property'],
      does_business: 'yes',
      overlap:
        'The company licenses software that was written under the monitoring award. One doctoral student works for the company in the summer.',
    }),
    acts: [
      submit([25, '14:50'], () => ({ discloser_signature: markOf('wei') })),
      ...decide('diane', [23, '10:19'], 'forward', {
        values: () => ({
          manager_statement:
            'I recommend a different supervisor for the student. The teaching duties are not affected.',
        }),
      }),
      ...decide('julia', [18, '13:06'], 'refer_to_committee', {
        values: () => ({
          conflict_level: 'Actual conflict',
          proposed_plan:
            'The student gets an independent supervisor. Purchases from the company need the approval of the dean. The interest is stated in all publications of the project.',
        }),
        minutes: 52,
      }),
      vote('helen', [15, '09:48'], 'The plan protects the student and the integrity of the award.'),
      vote(
        'joel',
        [13, '14:27'],
        'The license agreement already contains the required disclosure clause.'
      ),
      vote('vivian', [11, '10:58'], 'I agree, with a yearly report to the committee.'),
      ...decide('wei', [9, '09:31'], 'accept', {
        values: () => ({ plan_signature: markOf('wei') }),
      }),
    ],
  },
  {
    name: 'waits for the chair',
    flow: 'disclosure',
    by: 'sarah',
    at: [4, '15:17'],
    values: () => ({
      subject: 'Paid review of coastal defense plans',
      department: 'Civil Engineering',
      disclosure_type: 'New interest',
      has_interest: 'yes',
      interests: [
        { organization: 'Seabrook County', relationship: 'Technical reviewer', yearly_value: 6400 },
      ],
      relationship: ['Paid consulting'],
      does_business: 'no',
      overlap:
        'The review takes six days in the next two quarters and uses no University equipment.',
    }),
    acts: [submit([4, '15:33'], () => ({ discloser_signature: markOf('sarah') }))],
  },
]

const facilities: readonly Story[] = [
  {
    name: 'reopened by the person who asked',
    flow: 'facilities',
    by: 'monica',
    at: [12, '08:24'],
    values: () => ({
      summary: 'Airflow in the soils laboratory',
      department: 'Civil Engineering',
      building: 'Whitlock Engineering Center',
      room: 'Room 118',
      category: 'Heating and cooling',
      priority: 'Safety concern',
      description:
        'Dust from the sieving station spreads into the room. The extraction arm has almost no flow.',
      access_times: ['Mornings', 'After hours'],
      site_phone: '+1 555 010 0119',
      photo: 'soils-laboratory-floor-plan.png',
      chargeable: 'no',
    }),
    acts: [
      submit([12, '08:33']),
      ...decide('denise', [12, '10:47'], 'assign', {
        values: (x) => ({
          work_order: 'WO-78214',
          trade: 'Mechanical shop',
          scheduled_for: x.date(-9),
          estimate: 640,
        }),
      }),
      ...decide('gary', [8, '14:51'], 'complete', {
        values: (x) => ({
          completed_on: x.date(-8),
          labor_hours: 5.5,
          materials: [{ description: 'Fan belt', quantity: 1, cost: 38 }],
          completion_note:
            'Belt replaced and filter cleaned. Flow measured at 70 percent of the design value.',
        }),
      }),
      ...decide('monica', [6, '09:39'], 'reopen', {
        values: () => ({
          satisfaction: 'Resolved with follow-up',
          follow_up: 'The arm at the second station still has no flow.',
        }),
        comment:
          'The first station works. The second one was not repaired. Please see the photograph.',
      }),
      claim('gary', [5, '07:52']),
      say(
        'gary',
        [4, '15:28'],
        'The duct to the second station is blocked above the ceiling. We need access before eight in the morning.'
      ),
    ],
  },
  {
    name: 'confirmation',
    flow: 'facilities',
    by: 'monica',
    at: [9, '13:16'],
    values: () => ({
      summary: 'Emergency eyewash in the concrete laboratory',
      department: 'Civil Engineering',
      building: 'Structures Laboratory',
      room: 'Room 106',
      category: 'Safety equipment',
      priority: 'Safety concern',
      description: 'The safety inspection asks for a second eyewash station next to the mixer.',
      access_times: ['Mornings', 'Afternoons'],
      chargeable: 'yes',
      cost_center: '20-4110',
    }),
    acts: [
      submit([9, '13:25']),
      ...decide('denise', [8, '08:38'], 'assign', {
        values: (x) => ({
          work_order: 'WO-78239',
          trade: 'Plumbing shop',
          scheduled_for: x.date(-4),
          estimate: 1980,
        }),
      }),
      ...decide('diane', [7, '15:21'], 'approve', { comment: 'Covered by the safety allocation.' }),
      ...decide('gary', [3, '13:59'], 'complete', {
        values: (x) => ({
          completed_on: x.date(-3),
          labor_hours: 9,
          materials: [
            { description: 'Eyewash station', quantity: 1, cost: 860 },
            { description: 'Copper pipe and valves', quantity: 1, cost: 214 },
          ],
          completion_note: 'Station installed and flow tested. The weekly test starts next Monday.',
        }),
      }),
    ],
  },
  {
    name: 'late assignment',
    flow: 'facilities',
    by: 'steven',
    at: [7, '10:22'],
    values: () => ({
      summary: 'Accessible counter in the registration hall',
      department: 'Registrar',
      building: 'Student Services Building',
      room: 'Registration hall',
      category: 'Carpentry',
      priority: 'Urgent',
      description:
        'A student complaint showed that no counter has the height that the accessibility standard requires. Legal Affairs asked for a date.',
      access_times: ['After hours', 'Weekends'],
      chargeable: 'no',
    }),
    acts: [
      submit([7, '10:35']),
      say(
        'steven',
        [2, '11:26'],
        '@Carlos Mendoza Legal Affairs has to answer the complaint by the end of next week. Is there a date for the work?'
      ),
    ],
  },
]

const exceptions: readonly Story[] = [
  {
    name: 'legacy data system',
    flow: 'exception',
    by: 'hannah',
    at: [6, '09:58'],
    values: (x) => ({
      summary: 'Network connection for the crane computer',
      department: 'Civil Engineering',
      policy_area: 'Information security',
      policy_section: 'Endpoint standard, section 4.2',
      reason:
        'The control software runs only on an operating system without updates. The replacement of the crane hoist is planned for next year.',
      risk: 'An attack on the computer could reach other systems in the laboratory network.',
      controls:
        'Separate network segment, no internet access, one connection to the log server, and a weekly review of the logs.',
      term: 'Up to one year',
      ends_on: x.date(230),
      evidence: 'crane-network-diagram.pdf',
    }),
    acts: [
      submit([6, '10:14']),
      ...decide('diane', [5, '16:07'], 'approve'),
      claim('priya', [4, '13:41']),
      say(
        'priya',
        [4, '14:16'],
        'Which port does the connection to the log server use? The diagram shows two.',
        {
          about: 'evidence',
        }
      ),
      say(
        'hannah',
        [3, '08:29'],
        'Only the encrypted one. I replaced the diagram in the laboratory folder.',
        {
          reply: true,
        }
      ),
    ],
  },
]

/** How many workdays closer to today a story is than its lines say, so that few of them are late. */
const CLOSER: Readonly<Record<string, number>> = {
  'Emergency repair of the overhead crane': 3,
  'Laser displacement sensors for the Route 9 bridge': 5,
  'the first visit to a partner abroad': 2,
  'changed after the approval': 1,
  'waits for the signature of the director': 2,
  'privileged access for the payroll upgrade': 1,
  'escalated to the CISO': 3,
  'reassigned while a colleague is away': 3,
  'waits for the dean': 4,
  'legacy data system': 2,
  'faculty position before the committee': 1,
  'waits for the chair': 2,
}

/** The purchase that waits for the approval of the first person that a visitor is. */
const FIRST = '24 student workstations for Whitlock 140'

/** The workday on which it was submitted, so that it is due next: tomorrow, when the calendar lets it. */
function submitted(now: number): number {
  const minutes = FLOWS.purchase
    .definition({ user: String, team: String, group: String })
    .steps.find((step) => step.key === 'department_approval')?.deadlineMinutes
  const due = (days: number): number => timeOf(now, [days, '10:44']) + (minutes ?? 0) * 60_000
  return [3, 2].find((days) => due(days) > now + 6 * 3_600_000) ?? 1
}

function closer(story: Story, now: number): Story {
  const days = story.name === FIRST ? 3 - submitted(now) : (CLOSER[story.name] ?? 0)
  const move = ([workdays, clock]: Moment): Moment => [workdays - days, clock]
  return {
    ...story,
    at: move(story.at),
    acts: story.acts.map((act) => ({ ...act, at: move(act.at) })),
  }
}

/** The requests that are written by hand, for a history that ends now. */
export const written = (now: number): readonly Story[] =>
  [
    ...purchases,
    ...travel,
    ...contracts,
    ...accessRequests,
    ...vendors,
    ...positions,
    ...proposals,
    ...disclosures,
    ...facilities,
    ...exceptions,
  ].map((story) => closer(story, now))
