// FM-1, DE-4, ADR 0031: the files that the people of the demo attached. Each is
// a small PDF made from the answers of its own request, so a quotation has the
// items and the total that the form has, or a floor plan (plan.ts). The bytes are the same for the same
// history (I6), because a signature covers their digest.

import { createHash } from 'node:crypto'
import type { JsonValue } from '../../engine/definition.js'
import type { FileValue, StoredFile } from '../../engine/files.js'
import { ORGANIZATION } from './people.js'
import { floorPlan } from './plan.js'

export type DemoFile = {
  readonly file: StoredFile
  readonly bytes: Uint8Array
  readonly by: string
  readonly at: number
}

type Values = Readonly<Record<string, JsonValue>>
type Row = readonly [string, string]

/** What stands on the page. */
type Sheet = {
  readonly from: string
  readonly title: string
  readonly rows: readonly Row[]
  readonly table?: {
    readonly head: readonly string[]
    readonly rows: readonly (readonly string[])[]
  }
  readonly text: readonly string[]
  readonly plan?: true
}

/** The file that one answer names, with the content that belongs to it. */
export function demoFile(
  name: string,
  about: {
    readonly instanceId: string
    readonly field: string
    readonly values: Values
    readonly by: string
    readonly at: number
  }
): DemoFile {
  const { instanceId, field, values, by, at } = about
  const date = new Date(at).toISOString().slice(0, 10)
  const image = name.endsWith('.png')
  const bytes = image
    ? floorPlan({ building: String(values.building), room: String(values.room), date })
    : pdf(sheetOf(field, name, values), date)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const seed = createHash('sha256').update(`${instanceId}\n${field}\n${sha256}`).digest('hex')
  const file: StoredFile = {
    // A version 8 UUID: its digits come from what the file is for.
    id: `${seed.slice(0, 8)}-${seed.slice(8, 12)}-8${seed.slice(13, 16)}-a${seed.slice(17, 20)}-${seed.slice(20, 32)}`,
    name,
    size: bytes.length,
    type: image ? 'image/png' : 'application/pdf',
    sha256,
    instanceId,
    field,
  }
  return { file, bytes, by, at }
}

/** The part of a stored file that goes into the answer. */
export function demoValue({ id, name, size, type, sha256 }: FileValue): FileValue {
  return { id, name, size, type, sha256 }
}

function sheetOf(field: string, name: string, values: Values): Sheet {
  const say = (key: string): string => {
    const value = values[key]
    if (Array.isArray(value)) return value.filter((each) => typeof each === 'string').join(', ')
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }
  const sum = (key: string): string => (typeof values[key] === 'number' ? money(values[key]) : '')
  const rows = (...pairs: readonly Row[]): readonly Row[] => pairs.filter(([, text]) => text !== '')
  const revised = /revised|signed|final|-2\./.test(name) ? ', revised' : ''
  const vendor = say('legal_name') || say('vendor_name') || say('counterparty')
  const lines = (Array.isArray(values.lines) ? values.lines : []) as readonly Values[]
  switch (field) {
    case 'quotations':
      return {
        from: vendor || 'Supplier',
        title: `Quotation${revised}`,
        rows: rows(
          ['For', `${ORGANIZATION}, ${say('department')}`],
          ['Subject', say('title')],
          ['Deliver to', say('delivery_location')],
          ['Needed by', say('needed_by')],
          ['Contact', say('vendor_email')]
        ),
        table: {
          head: ['Description', 'Quantity', 'Unit price', 'Amount'],
          rows: [
            ...lines.map((line) => {
              const [count, price] = [Number(line.quantity ?? 1), Number(line.unit_price ?? 0)]
              return [
                String(line.description ?? ''),
                String(count),
                money(price),
                money(count * price),
              ]
            }),
            ['Total', '', '', sum('total')],
          ],
        },
        text: [
          'Prices are in US dollars and hold for 60 days. Delivery is included. Payment is due 30 days after the invoice.',
        ],
      }
    case 'contractor_invoice':
      return {
        from: say('contractor') || 'Contractor',
        title: `Invoice${revised}`,
        rows: rows(
          ['For', ORGANIZATION],
          ['Work', say('summary')],
          ['Place', [say('building'), say('room')].filter(Boolean).join(', ')],
          ['Amount', sum('actual_cost') || sum('cost')]
        ),
        text: [say('work_done') || say('description'), 'Payment is due 30 days after the date.'],
      }
    case 'itinerary':
      if (name.includes('agenda')) {
        return {
          from: say('trip') || 'Event',
          title: `Agenda${revised}`,
          rows: rows(
            ['Place', say('destination')],
            ['Opens', say('departs')],
            ['Closes', say('returns')],
            ['Registration', sum('registration')]
          ),
          table: {
            head: ['Session', 'Time'],
            rows: [
              ['Registration and opening', '8:30 to 9:15'],
              ['Keynote and discussion', '9:15 to 10:30'],
              ['Parallel sessions, morning', '10:45 to 12:15'],
              ['Parallel sessions, afternoon', '13:30 to 15:00'],
              ['Working groups', '15:15 to 16:45'],
              ['Reception', '17:30'],
            ],
          },
          text: ['The hours are the same on each day. Registration includes lunch.'],
        }
      }
      return {
        from: 'University travel desk',
        title: `Itinerary and estimate${revised}`,
        rows: rows(
          ['Trip', say('trip')],
          ['Destination', say('destination')],
          ['Departs', say('departs')],
          ['Returns', say('returns')]
        ),
        table: {
          head: ['Item', 'Estimate'],
          rows: [
            ...(['airfare', 'lodging', 'meals', 'registration'] as const).flatMap((key) =>
              sum(key) === '' ? [] : [[key[0].toUpperCase() + key.slice(1), sum(key)]]
            ),
            ['Total', sum('total')],
          ],
        },
        text: [say('purpose'), 'Fares are those of the day of this document and may change.'],
      }
    case 'budget_file': {
      const [direct, rate] = [Number(values.direct_costs ?? 0), Number(values.indirect_rate ?? 0)]
      return {
        from: ORGANIZATION,
        title: `Detailed budget and justification${revised}`,
        rows: rows(
          ['Project', say('proposal_title')],
          ['Sponsor', say('sponsor')],
          ['Period', `${say('period_start')} to ${say('period_end')}`]
        ),
        table: {
          head: ['Category', 'Amount'],
          rows: [
            ['Personnel and benefits', money(Math.round(direct * 0.62))],
            ['Equipment and supplies', money(Math.round(direct * 0.24))],
            ['Travel', money(direct - Math.round(direct * 0.62) - Math.round(direct * 0.24))],
            ['Direct costs', money(direct)],
            [`Indirect costs, ${rate} percent`, money(Number(values.total ?? 0) - direct)],
            ['Total', sum('total')],
          ],
        },
        text: [
          'Personnel covers the investigators and two graduate assistants for the whole period.',
        ],
      }
    }
    case 'narrative':
      return {
        from: `${ORGANIZATION}, ${say('department')}`,
        title: say('proposal_title') || 'Project narrative',
        rows: rows(
          ['Sponsor', say('sponsor')],
          ['Type', say('proposal_type')],
          ['Period', `${say('period_start')} to ${say('period_end')}`]
        ),
        text: [
          'Summary. The project joins field measurements with a model that the group has tested on two earlier sites. It asks which conditions change the result, and by how much.',
          'Plan. The first year sets up the instruments and the protocol. The second year collects the data at three sites. The last year compares the model with the measurements and publishes both.',
          'People. The investigators lead the work with two graduate students. An advisory group of three meets twice a year.',
          'Data. The data and the code are deposited in the university repository when the project ends.',
        ],
      }
    case 'draft':
    case 'reviewed_draft':
      return {
        from: ORGANIZATION,
        title: say('agreement_title') || 'Agreement',
        rows: rows(
          ['Between', `${ORGANIZATION} and ${vendor}`],
          ['Type', say('agreement_type')],
          ['Term', `${say('term_start')} to ${say('term_end')}`],
          ['Value', sum('value')],
          ['State', field === 'draft' ? `Draft${revised}` : 'Reviewed by the contracts office']
        ),
        text: [
          '1. Services. The supplier provides the services that Schedule A describes, with the care of a professional in the field.',
          '2. Payment. The University pays correct invoices 30 days after it receives them. Travel needs approval before it is booked.',
          '3. Data. The supplier uses the data of the University for the services only, keeps them in the United States and returns or deletes them when the agreement ends.',
          '4. Liability. Each party is liable for its own acts. The supplier keeps the insurance that Schedule B names.',
          '5. End. Either party may end the agreement with 60 days of notice in writing.',
          ...(say('known_issues') === '' ? [] : [`Open point: ${say('known_issues')}`]),
        ],
      }
    case 'position_description':
      return {
        from: `${ORGANIZATION}, ${say('department')}`,
        title: `${say('position_title') || 'Position'}${revised}`,
        rows: rows(
          ['Group', say('employee_group')],
          ['Full-time equivalent', say('fte')],
          ['Starts', say('start_date')],
          ['Salary', `${sum('salary_minimum')} to ${sum('salary_maximum')}`]
        ),
        text: [
          say('justification'),
          'Duties. Plans and carries out the work of the position, keeps records that others can follow, and helps to train students and new staff.',
          'Required. A degree in the field or equal experience, two years of similar work, and clear writing.',
          'Preferred. Experience at a university and with sponsored projects.',
        ],
      }
    case 'photo':
      return {
        from: `${ORGANIZATION}, Facilities`,
        title: `Sketch of the place: ${say('summary')}`,
        rows: rows(
          ['Building', say('building')],
          ['Room', say('room')],
          ['Category', say('category')]
        ),
        text: [say('description')],
        plan: true,
      }
    default:
      return {
        from: vendor || ORGANIZATION,
        title: `${words(field)}${revised}`,
        rows: rows(
          ['Name', say('legal_name')],
          ['Type', say('vendor_type')],
          ['Address', say('registered_address')],
          ['Contact', say('contact_name')],
          ['Subject', say('summary')],
          ['Policy', say('policy_section')],
          ['Data', say('data_types')],
          ['Ends', say('ends_on')]
        ),
        text: [say('services') || say('reason'), say('risk'), say('controls')].filter(Boolean),
      }
  }
}

const words = (key: string): string => key[0].toUpperCase() + key.slice(1).replaceAll('_', ' ')

const WHOLE = new Intl.NumberFormat('en-US')
const CENTS = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2 })
const money = (amount: number): string => `$${(amount % 1 === 0 ? WHOLE : CENTS).format(amount)}`

/** One page of A4 as PDF 1.4, with the fonts that every reader has. */
function pdf(sheet: Sheet, date: string): Uint8Array {
  const out: string[] = []
  const write = (x: number, y: number, size: number, text: string, bold = false): void => {
    out.push(`BT /${bold ? 'B' : 'R'} ${size} Tf ${x} ${y} Td (${escaped(text)}) Tj ET`)
  }
  const right = (x: number, y: number, size: number, text: string, bold = false): void =>
    write(Math.round(x - size * widthOf(text, bold)), y, size, text, bold)
  const rule = (y: number, gray = 0.8): void => {
    out.push(`${gray} G 0.6 w 56 ${y} m 539 ${y} l S`)
  }
  let y = 780
  write(56, y, 11, sheet.from, true)
  right(539, y, 10, date)
  rule(y - 12, 0.5)
  y -= 52
  for (const line of wrapped(sheet.title, 44)) {
    write(56, y, 18, line, true)
    y -= 24
  }
  y -= 8
  for (const [label, text] of sheet.rows) {
    write(56, y, 10, label)
    const lines = wrapped(text, 66)
    for (const line of lines) {
      write(180, y, 10, line)
      y -= 15
    }
    y -= 2
  }
  y -= 12
  if (sheet.table !== undefined) {
    const { head, rows } = sheet.table
    const ends = head.length === 2 ? [0, 539] : [0, 370, 455, 539]
    const line = (cells: readonly string[], bold: boolean): void => {
      write(56, y, 10, wrapped(cells[0] ?? '', 52)[0] ?? '', bold)
      cells.forEach((cell, index) => {
        if (index > 0) right(ends[index] ?? 539, y, 10, cell, bold)
      })
      rule(y - 6)
      y -= 20
    }
    line(head, true)
    for (const row of rows) line(row, row[0] === 'Total')
    y -= 12
  }
  if (sheet.plan === true) {
    // Two rooms, a door and a cross where the fault is.
    out.push(`0.3 G 1.4 w 56 ${y - 190} 300 190 re S 226 ${y - 190} m 226 ${y - 70} l S`)
    out.push(`226 ${y - 40} m 226 ${y} l S 0.8 w 226 ${y - 70} m 254 ${y - 50} l S`)
    out.push(`1 w 290 ${y - 130} m 306 ${y - 146} l 306 ${y - 130} m 290 ${y - 146} l S`)
    write(66, y - 18, 9, 'Next room')
    write(236, y - 18, 9, sheet.rows.find(([label]) => label === 'Room')?.[1] ?? 'Room')
    write(312, y - 142, 9, 'Here')
    y -= 220
  }
  for (const paragraph of sheet.text) {
    for (const line of wrapped(paragraph, 92)) {
      write(56, y, 10, line)
      y -= 15
    }
    y -= 8
  }
  rule(52)
  write(
    56,
    38,
    8,
    'Sample document, page 1 of 1. The organization and every name in it are made up.'
  )
  return assembled(out.join('\n'))
}

/** The objects, their places in the file and the trailer. The text is Latin-1, so a letter is a byte. */
function assembled(content: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /R 5 0 R /B 6 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...['Helvetica', 'Helvetica-Bold'].map(
      (font) => `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`
    ),
  ]
  let text = '%PDF-1.4\n'
  const places = objects.map((object, index) => {
    const at = text.length
    text += `${index + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const start = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  text += places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  const bytes = new Uint8Array(text.length)
  for (let at = 0; at < text.length; at += 1) bytes[at] = text.charCodeAt(at)
  return bytes
}

/** The width of a figure or a short word in Helvetica, in parts of its size. */
function widthOf(text: string, bold: boolean): number {
  let width = 0
  for (const letter of text) {
    if (/[.,: ]/.test(letter)) width += 0.278
    else if (/[\d$]/.test(letter)) width += 0.556
    else width += /[ilt]/.test(letter) ? 0.28 : /[mM]/.test(letter) ? 0.86 : bold ? 0.6 : 0.55
  }
  return width
}

function escaped(text: string): string {
  return text.replace(/[^\x20-\xff]/g, '?').replace(/[\\()]/g, '\\$&')
}

/** The words of a text in lines of at most `width` letters. */
function wrapped(text: string, width: number): readonly string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line !== '' && line.length + word.length + 1 > width) {
      lines.push(line)
      line = word
    } else line = line === '' ? word : `${line} ${word}`
  }
  if (line !== '') lines.push(line)
  return lines
}
