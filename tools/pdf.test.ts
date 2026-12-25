import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect, test } from 'vitest'
import type { InstanceView } from '../engine/instances.js'
import { type InstancePdfInput, renderInstancePdf } from '../engine/pdf.js'
import { tableOf } from '../engine/rows.js'
import type { TimelineEntry } from '../engine/timeline.js'
import { readFont } from '../server/fonts.js'

// Issue OU-1, FM-3, VT-2, VT-5, VT-8, FM-8, I4, I6, I8: the PDF renderer is a
// read of the `InstanceView` that the engine decided. These checks run without
// the stack: a visible answer reaches the page and a hidden one does not, the
// words are those of the screens and never a key, an id or an event type, a name
// of any script stays readable, and the same input and clock give the same bytes.

const STANDARD_FONTS = join(
  import.meta.dirname,
  '..',
  'node_modules',
  'pdfjs-dist',
  'standard_fonts'
)

/** The form as one step sees it: one visible field and one hidden value. */
function view(): InstanceView {
  return {
    instanceId: 'instance-1',
    status: {
      step: 2,
      totalSteps: 3,
      currentStep: 'dean_approval',
      holder: 'user-2',
      state: 'in-progress',
      skipped: [],
    },
    tracker: [
      {
        key: 'chair',
        state: 'skipped',
        condition: { '<=': [{ var: 'credits' }, 2] },
      },
      {
        key: 'dean_approval',
        state: 'opened',
        holder: 'user-2',
        startAt: 1_700_000_000_000,
        dueAt: 1_700_400_000_000,
      },
      { key: 'registrar', state: 'not-reached' },
    ],
    visible: ['summary'],
    editable: [],
    required: ['summary'],
    collapsed: [],
    values: { summary: 'Three extra credits', secret: 'Hidden value' },
    fields: [{ key: 'summary', control: 'text', label: 'Summary' }],
    outcomes: [],
    allowedOutcomes: [],
    version: 5,
    previousSteps: [],
    notes: [],
    canWithdraw: false,
    canCancel: false,
    canRelease: false,
    canReassign: false,
    canDecide: false,
    canTakeOver: false,
  }
}

/** The timeline of the request, with one connector call that the page leaves out. */
const timeline: readonly TimelineEntry[] = [
  { seq: 1, at: 1_700_000_000_000, actor: 'user-1', type: 'instance.started@1' },
  { seq: 2, at: 1_700_000_000_000, actor: 'user-1', type: 'instance.submitted@1' },
  {
    seq: 3,
    at: 1_700_000_001_000,
    actor: 'user-1',
    type: 'connector.called@1',
    call: { operation: 'lookup', time: 1_700_000_001_000, outcome: 'ok' },
  },
  {
    seq: 4,
    at: 1_700_086_400_000,
    actor: 'user-3',
    type: 'step.completed@1',
    step: 'advisor',
    outcome: 'approve',
    comment: 'Within the limit',
  },
]

const input: InstancePdfInput = {
  form: 'Course overload',
  number: 'REQ-1042',
  subject: 'Three extra credits',
  organization: 'Harrowfield State University',
  timeZone: 'America/New_York',
  printedBy: 'Eric Halvorsen',
  now: 1_700_100_000_000,
  definition: {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [],
        sections: [
          { key: 'course_load', fields: [{ key: 'summary', control: 'text', label: 'Summary' }] },
        ],
      },
      { key: 'advisor', targets: [] },
    ],
  },
  starter: 'user-1',
  view: view(),
  names: { 'user-1': 'Wei Zhang', 'user-2': 'Vivian Osborne', 'user-3': 'Steven Cho' },
  timeline,
  fonts: readFont,
}

/** The pages of one rendered PDF, as text. */
async function pagesOf(pdf: Buffer): Promise<readonly string[]> {
  const document = await pdfjs.getDocument({
    data: new Uint8Array(pdf),
    standardFontDataUrl: `${STANDARD_FONTS}/`,
  }).promise
  const pages: string[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const { items } = await (await document.getPage(index)).getTextContent()
    pages.push(
      items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
    )
  }
  return pages
}

const textOf = async (pdf: Buffer): Promise<string> => (await pagesOf(pdf)).join('\n')

test('#OU-1 the page names the request, shows the visible answers and who decided', async () => {
  const pdf = renderInstancePdf(input)
  expect(pdf.subarray(0, 5).toString(), 'the buffer starts with the PDF header').toBe('%PDF-')
  const text = await textOf(pdf)
  for (const said of [
    'Harrowfield State University Three extra credits In review REQ-1042',
    'Requester Wei Zhang Submitted Nov 14, 2023, 5:13 PM Step 2 of 3 Dean approval Due Nov 19, 2023',
    'Course load Summary Three extra credits',
    'Approvals Step Person Outcome Date Request Wei Zhang Submitted Nov 14, 2023, 5:13 PM',
    'Advisor Steven Cho Approved Nov 15, 2023, 5:13 PM Within the limit',
    'Dean approval Vivian Osborne In review Due Nov 19, 2023, 8:20 AM',
    'Not needed: Chair.',
    'Still to come: Registrar.',
    'Printed by Eric Halvorsen on Wed, Nov 15, 2023, 9:00 PM EST',
    'Page 1 of 1',
  ]) {
    expect(text).toContain(said)
  }
  expect(text, 'a hidden value').not.toContain('Hidden value')
  expect(text, 'no id, key, event type or call').not.toMatch(
    /instance-1|user-\d|@1|dean_approval|lookup/
  )
})

test('VT-2 WF-1 a coming step that the answers leave out stands under Not needed', async () => {
  const seen = view()
  const tracker = seen.tracker.map((step) =>
    step.key === 'registrar' ? { ...step, notNeeded: true as const } : step
  )
  const text = await textOf(renderInstancePdf({ ...input, view: { ...seen, tracker } }))
  expect(text).toContain('Not needed: Chair, Registrar.')
  expect(text).not.toContain('Still to come')
})

test('#OU-1 AS-1 a step that nobody claimed names the people who can take it, as the page does', async () => {
  const seen = view()
  const open = {
    ...seen,
    status: { ...seen.status, holder: undefined },
    tracker: seen.tracker.map((step) => ({ ...step, holder: undefined })),
  }
  const one = await textOf(renderInstancePdf({ ...input, view: open, assignees: ['user-1'] }))
  expect(one).not.toContain('Not claimed')
  expect(one).toContain('Dean approval Wei Zhang Waiting Due Nov 19')
})

test('#OU-1 I6 the same input and clock give the same PDF bytes', () => {
  expect(renderInstancePdf(input).equals(renderInstancePdf(input))).toBe(true)
})

test('#OU-1 ID-4 a name keeps its letters in every script', async () => {
  const names = {
    'user-1': 'Zoë Nguyễn Thị Phương',
    'user-2': 'Αλέξανδρος Παπαδόπουλος',
    'user-3': 'Владислав Щербаков',
  }
  const text = await textOf(renderInstancePdf({ ...input, names, printedBy: '李小龍 김민준' }))
  for (const name of [...Object.values(names), '李小龍', '김민준']) {
    expect(text.normalize('NFC')).toContain(name)
  }
  // The browser edition brings no font: the page still says what it can.
  const plain = await textOf(renderInstancePdf({ ...input, names, fonts: undefined }))
  expect(plain).toContain('Zoë')
  expect(plain).toContain('Three extra credits')
})

test('#OU-1 FM-1 rows are a table that goes on over the pages, with amounts and a total', async () => {
  const lines = Array.from({ length: 60 }, (_, index) => ({
    unit_price: 12.5,
    description: `Part ${index + 1}`,
    quantity: 2,
  }))
  const label = 'Line items: description, quantity and unit price'
  const field = { key: 'lines', control: 'repeating' as const, label, currency: 'USD' }
  const pages = await pagesOf(
    renderInstancePdf({
      ...input,
      view: { ...view(), fields: [field], values: { lines }, required: [], visible: ['lines'] },
    })
  )
  expect(pages.length).toBeGreaterThan(2)
  for (const page of pages.slice(0, 2)) {
    expect(page).toContain('Description Quantity Unit price Amount')
  }
  expect(pages[1]).toContain('REQ-1042 Three extra credits')
  expect(pages.join(' ')).toContain('Part 60 2 $12.50 $25.00 Total $1,500.00')
  expect(tableOf('Rows', [{ cost: 3, name: 'A' }, { cost: 4, name: '' }, {}])).toMatchObject({
    title: 'Rows',
    columns: [{ key: 'name' }, { key: 'cost', kind: 'money' }],
    rows: [{ cost: 3 }, { cost: 4 }],
    total: 7,
  })
})

test('#OU-1 FM-1 an amount under the rows that says their total is there once', async () => {
  const lines = { key: 'lines', control: 'repeating' as const, label: 'Items', currency: 'USD' }
  const total = { key: 'total', control: 'money' as const, label: 'Total', currency: 'USD' }
  const text = (sum: number): Promise<string> =>
    textOf(
      renderInstancePdf({
        ...input,
        view: {
          ...view(),
          fields: [lines, total],
          values: { lines: [{ cost: 3 }, { cost: 4 }], total: sum },
          required: [],
          visible: ['lines', 'total'],
        },
      })
    )
  expect((await text(7)).match(/\$7\.00/g)).toHaveLength(1)
  // Another amount is no total of these rows, so both stand there.
  expect(await text(9)).toMatch(/\$7\.00.*\$9\.00/)
})

test('#OU-1 VT-8 the conversation stands at the end, an answer under its comment', async () => {
  const comment = {
    seq: 5,
    at: 1_700_000_005_000,
    audience: 'everyone' as const,
    mentions: [],
  }
  const text = await textOf(
    renderInstancePdf({
      ...input,
      comments: [
        { ...comment, id: 'c1', actor: 'user-3', text: 'Which term?', about: { field: 'summary' } },
        { ...comment, id: 'c2', actor: 'user-2', text: 'Another thread' },
        { ...comment, id: 'c3', actor: 'user-1', text: 'The spring term', replyTo: 'c1' },
      ],
    })
  )
  expect(text).toMatch(
    /Comments Steven Cho .* about Summary Which term\? Wei Zhang .* The spring term Vivian Osborne .* Another thread/
  )
})

test('FM-8 the PDF shows each signature with its name, time, meaning, hash and check', async () => {
  const signature = {
    field: 'approval',
    step: 'director',
    signer: 'user:ingrid',
    at: 1_700_000_003_000,
    statement: 'I approve this purchase',
    definitionVersion: 'v'.repeat(64),
    hash: 'abcdef0123456789'.repeat(4),
  }
  const signed: InstancePdfInput = {
    ...input,
    names: { 'user:ingrid': 'Ingrid Soto' },
    view: {
      ...view(),
      fields: [
        { key: 'approval', control: 'signature', label: 'Approval' },
        { key: 'third', control: 'signature', label: 'Witness' },
      ],
      signatures: [
        {
          ...signature,
          method: 'drawn',
          strokes: [
            [20, 140, 60, 40, 110, 150, 150, 60, 210, 150],
            [230, 100, 300, 90, 420, 120, 580, 60],
          ],
          state: 'valid',
          changed: [],
        },
        {
          ...signature,
          field: 'second',
          method: 'typed',
          name: 'Ingrid Soto',
          state: 'changed',
          changed: [{ key: 'total', label: 'Total with tax' }],
        },
      ],
    },
  }
  const pdf = renderInstancePdf(signed)
  const text = await textOf(pdf)
  expect(text).toContain('Approval Signed by Ingrid Soto Witness Not signed')
  expect(text).toContain('I approve this purchase Ingrid Soto, Director')
  expect(text).toContain('Signed on Tue, Nov 14, 2023, 5:13 PM EST, drawn by hand')
  expect(text).toContain('Fingerprint abcdef0123456789')
  expect(text).not.toContain('abcdef0123456789a')
  expect(text).toContain('Valid: nothing changed after the signature')
  expect(text).toContain('Changed after the signature: Total with tax')
  expect(renderInstancePdf(signed).equals(pdf)).toBe(true)
})

test('#317 WF-6 a step with parts has a row for each part that waits, and names those not needed', async () => {
  const seen = view()
  const step = {
    key: 'dean_approval',
    targets: [],
    parts: [
      { key: 'legal', targets: [] },
      { key: 'finance', label: 'Finance office', targets: [] },
      { key: 'it', label: 'IT', targets: [] },
      { key: 'safety', targets: [] },
    ],
  }
  const tracker = seen.tracker.map((one) =>
    one.key === 'dean_approval'
      ? {
          key: one.key,
          state: 'opened' as const,
          parts: [
            { key: 'legal', state: 'approved' as const },
            {
              key: 'finance',
              label: 'Finance office',
              state: 'waiting' as const,
              pending: ['user-1', 'user-2'],
              required: 2,
              approvals: 0,
              dueAt: 1_700_400_000_000,
            },
            {
              key: 'it',
              label: 'IT',
              state: 'waiting' as const,
              pending: [],
              unroutable: true as const,
            },
            { key: 'safety', state: 'skipped' as const },
          ],
        }
      : one
  )
  const decided: TimelineEntry = {
    seq: 5,
    at: 1_700_086_500_000,
    actor: 'user-3',
    type: 'step.decided@1',
    step: 'dean_approval',
    part: 'legal',
    outcome: 'approve',
  }
  const definition = { ...input.definition, steps: [...input.definition.steps, step] }
  const text = await textOf(
    renderInstancePdf({
      ...input,
      definition,
      view: { ...seen, tracker },
      timeline: [...timeline, decided],
    })
  )
  for (const said of [
    'Dean approval: Legal Steven Cho Approved Nov 15, 2023, 5:15 PM',
    'Dean approval: Finance office Wei Zhang and Vivian Osborne Waiting Due Nov 19, 2023, 8:20 AM 0 of 2 approvals',
    'Dean approval: IT No assignee Waiting',
    'Not needed: Chair, Safety (Dean approval).',
  ]) {
    expect(text).toContain(said)
  }
})
