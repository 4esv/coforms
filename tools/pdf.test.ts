import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect, test } from 'vitest'
import type { InstanceView } from '../engine/instances.js'
import { renderInstancePdf } from '../engine/pdf.js'
import type { TimelineEntry } from '../engine/timeline.js'

// Issue OU-1, FM-3, VT-2, VT-5, I4, I8, I13: the PDF renderer is a read of the
// `InstanceView` that the engine decided. These checks run without the stack:
// the visible field and its value reach the page, a hidden field and a hidden
// value do not, a connector call shows its operation, outcome and time and no
// response body, the skip condition is ASCII, and the same input and clock give
// the same bytes.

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
      currentStep: 'request',
      holder: 'user-1',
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
        key: 'request',
        state: 'opened',
        holder: 'user-1',
        startAt: 1_700_000_000_000,
        lastActivityAt: 1_700_000_001_000,
      },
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

/** The timeline of the instance, with one connector call (I13). */
const timeline: readonly TimelineEntry[] = [
  { seq: 1, at: 1_700_000_000_000, actor: 'user-1', type: 'instance.started@1' },
  {
    seq: 2,
    at: 1_700_000_001_000,
    actor: 'user-1',
    type: 'connector.called@1',
    call: { operation: 'lookup', time: 1_700_000_001_000, outcome: 'ok' },
  },
]

/** The text of one rendered PDF. */
async function textOf(pdf: Buffer): Promise<string> {
  const document = await pdfjs.getDocument({
    data: new Uint8Array(pdf),
    standardFontDataUrl: `${STANDARD_FONTS}/`,
  }).promise
  const pages: string[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index)
    const content = await page.getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
  }
  return pages.join('\n')
}

test('#OU-1 the PDF renders the visible form and history, not a hidden field or value', async () => {
  const pdf = renderInstancePdf({
    flowSlug: 'demo',
    flowTitle: 'Course Overload',
    instanceId: 'instance-1',
    actor: 'reader-1',
    step: 'request',
    now: 1_700_000_009_000,
    view: view(),
    timeline,
  })

  expect(pdf.subarray(0, 5).toString(), 'the buffer starts with the PDF header').toBe('%PDF-')
  const text = await textOf(pdf)
  expect(text).toContain('Course Overload')
  expect(text).toContain('Instance: instance-1')
  expect(text).toContain('Step: request')
  expect(text).toContain('Actor: reader-1')
  expect(text).toContain('Field: Summary (summary)')
  expect(text).toContain('Value: Three extra credits')
  expect(text).not.toContain('Hidden value')
  expect(text).toContain('Skipped when: at most (credits, 2)')
  expect(text).not.toContain('≤')
  expect(text).toContain('instance.started@1')
  expect(text, 'the connector call shows operation, outcome and time').toContain(
    'Call: lookup ok at 2023-11-14T22:13:21.000Z'
  )
  expect(text).not.toContain('body')
  expect(text).toContain('coforms - page 1 of 1')
})

test('#OU-1 the same input and clock give the same PDF bytes', () => {
  const input = {
    flowSlug: 'demo',
    flowTitle: 'Course Overload',
    instanceId: 'instance-1',
    actor: 'reader-1',
    step: 'request',
    now: 1_700_000_009_000,
    view: view(),
    timeline,
  }
  expect(renderInstancePdf(input).equals(renderInstancePdf(input))).toBe(true)
})

test('#296 OU-1 the PDF shows a TypeScript rule by its label', async () => {
  const condition = { ts: 'data.credits <= 2', label: 'Two credits or fewer' }
  const base = view()
  const pdf = renderInstancePdf({
    flowSlug: 'demo',
    flowTitle: 'Course Overload',
    instanceId: 'instance-1',
    actor: 'reader-1',
    step: 'request',
    now: 1_700_000_009_000,
    view: { ...base, tracker: [{ key: 'chair', state: 'skipped', condition }] },
    timeline: [],
  })
  expect(await textOf(pdf)).toContain('Skipped when: Two credits or fewer')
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
  const base = view()
  const input = {
    flowSlug: 'demo',
    instanceId: 'instance-1',
    actor: 'reader-1',
    step: 'director',
    now: 1_700_000_009_000,
    names: { 'user:ingrid': 'Ingrid Soto' },
    view: {
      ...base,
      fields: [{ key: 'approval', control: 'signature' as const, label: 'Approval' }],
      signatures: [
        {
          ...signature,
          method: 'drawn' as const,
          strokes: [
            [20, 140, 60, 40, 110, 150, 150, 60, 210, 150],
            [230, 100, 300, 90, 420, 120, 580, 60],
          ],
          state: 'valid' as const,
          changed: [],
        },
        {
          ...signature,
          field: 'second',
          method: 'typed' as const,
          name: 'Ingrid Soto',
          state: 'changed' as const,
          changed: [{ key: 'total', label: 'Total with tax' }],
        },
      ],
    },
    timeline: [],
  }
  const pdf = renderInstancePdf(input)
  const text = await textOf(pdf)
  expect(text).toContain('Value: signed, see Signatures')
  expect(text).toContain('I approve this purchase')
  expect(text).toContain('Signed by Ingrid Soto (user:ingrid)')
  expect(text).toContain('Time: 2023-11-14T22:13:23.000Z')
  expect(text).toContain('Hash: abcdef0123456789')
  expect(text).not.toContain('abcdef0123456789a')
  expect(text).toContain('Check: valid, nothing changed since the signature')
  expect(text).toContain('Check: changed after signing: Total with tax')
  expect(renderInstancePdf(input).equals(pdf)).toBe(true)
})
