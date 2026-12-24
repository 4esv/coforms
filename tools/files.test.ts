import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import type { Grant } from '../engine/authorize.js'
import { parse } from '../engine/definition.js'
import { csvLine, valueCell } from '../engine/export.js'
import { validateField } from '../engine/fields.js'
import { type FileValue, fileValue, redactFile, unknownFiles } from '../engine/files.js'
import type { Instance } from '../engine/instance.js'
import { checkSignature, signMarks } from '../engine/signature.js'
import { cleanName, disposition, mayShowInline, typeOfFile } from '../server/filetypes.js'

// FM-1, FM-4, FM-8, D5, I6, I8, ADR 0031: what a file may be, which one a client
// may name, and what a signature and a redaction do with it.

const FILE: FileValue = {
  id: 'f1',
  name: 'quote.pdf',
  size: 9,
  type: 'application/pdf',
  sha256: 'a'.repeat(64),
}
const definition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'item', control: 'text' },
          { key: 'quote', control: 'file' },
          { key: 'photo', control: 'file' },
          { key: 'approval', control: 'signature' },
        ],
      },
    ],
  })
)
const instance = (values: Instance['values']): Instance => ({
  instanceId: 'i1',
  definitionVersion: 'v1',
  connectorCalls: [],
  assignees: [],
  values,
})
const stored = new Map([['f1', { ...FILE, instanceId: 'i1', field: 'quote' }]])

test('FM-1 a file field takes what the server answered, and the bare name of an older request', () => {
  const field = { key: 'quote', control: 'file' } as const
  expect(validateField(field, FILE)).toBeUndefined()
  expect(validateField(field, 'quote.pdf')).toBeUndefined()
  for (const value of [
    {},
    { ...FILE, url: 'x' },
    { ...FILE, size: -1 },
    { ...FILE, sha256: 'z' },
  ]) {
    expect(validateField(field, value), JSON.stringify(value)).toMatchObject({ path: 'quote' })
  }
  expect(valueCell({ ...FILE })).toBe('quote.pdf')
  expect(valueCell([{ paper: { ...FILE } }])).toBe('paper: quote.pdf')
  // A name can look like a formula too.
  expect(csvLine([valueCell({ ...FILE, name: '=1+1.pdf' })])).toBe("'=1+1.pdf\r\n")
})

test('FM-4 I8 a client names only a file that was uploaded for this field of this request', () => {
  const refused = (values: Record<string, unknown>, held?: Instance['values']) =>
    unknownFiles(definition, instance(held), values, stored).map(({ path }) => path)
  expect(refused({ quote: { ...FILE }, item: { not: 'a file field' } })).toEqual([])
  expect(refused({ quote: 'quote.pdf' })).toEqual([])
  expect(refused({ photo: { ...FILE } }), 'another field').toEqual(['photo'])
  expect(refused({ quote: { ...FILE, name: 'other.pdf' } }), 'another name').toEqual(['quote'])
  expect(refused({ quote: { ...FILE, sha256: 'b'.repeat(64) } }), 'a digest').toEqual(['quote'])
  expect(refused({ quote: { ...FILE, id: 'f2' } }), 'an unknown id').toEqual(['quote'])
  expect(refused({ quote: { id: 'f1' } }), 'half a file').toEqual(['quote'])
  const other = unknownFiles(definition, { instanceId: 'i2' }, { quote: { ...FILE } }, stored)
  expect(other, 'another request').toHaveLength(1)
  // What the request holds already stays good, also when its content is gone.
  const gone = { ...FILE, id: 'f9' }
  expect(refused({ quote: gone }, { quote: gone })).toEqual([])
})

test('FM-8 a signature covers the digest of the file', () => {
  const signed = instance({ item: 'Crane', quote: { ...FILE } })
  const [step] = definition.steps
  if (step === undefined) throw new Error('no step')
  const { approval } = signMarks(signed, step, { approval: { typed: 'Ann Lee' } }, 'ann', 5)
  if (approval === undefined) throw new Error('no signature')
  expect(checkSignature(signed, 'approval', approval).state).toBe('valid')
  // The store may answer the keys in another order.
  const turned = Object.fromEntries(Object.entries(FILE).reverse())
  expect(
    checkSignature(instance({ item: 'Crane', quote: turned }), 'approval', approval).state
  ).toBe('valid')
  const swapped = instance({ item: 'Crane', quote: { ...FILE, sha256: 'c'.repeat(64) } })
  expect(checkSignature(swapped, 'approval', approval)).toMatchObject({
    state: 'changed',
    changed: ['quote'],
  })
})

test('D5 I4 a redaction needs its scope and a reason, and happens once', () => {
  const grants: readonly Grant[] = [{ principal: 'p', scopes: ['org.redact'], resource: 'org' }]
  const deps = { clock: () => 7, ids: () => 'op' }
  const held = instance({ quote: { ...FILE }, photo: 'old.jpg' })
  const redact = (field: string, reason: string, allowed = grants, log: never[] = []) =>
    redactFile(held, field, reason, 'p', { grants: allowed, log }, deps)
  expect(redact('quote', 'x', [])).toMatchObject({ accepted: false, status: 403 })
  expect(redact('quote', ' ')).toMatchObject({ accepted: false, status: 400 })
  expect(redact('photo', 'x')).toMatchObject({ accepted: false, status: 409 })
  const done = redact('quote', 'holds a home address')
  if (!done.accepted) throw new Error(done.reason)
  expect(done.operation).toMatchObject({ type: 'file.redacted@1', actor: 'p', at: 7 })
  const event = { ...done.operation, seq: 1, operationId: 'op' }
  expect(redact('quote', 'again', grants, [event] as never[])).toMatchObject({ status: 409 })
  const schema = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '..', 'schemas', 'events', 'file.redacted@1.json'),
      'utf8'
    )
  )
  expect(new Ajv2020().validate(schema, done.operation.payload)).toBe(true)
})

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'))

test('I8 the type of a file comes from its content, and the name has to agree', () => {
  const pdf = bytes('%PDF-1.7\n…')
  expect(typeOfFile('a.PDF', pdf)).toEqual({ type: 'application/pdf' })
  expect(typeOfFile('a.png', pdf)).toHaveProperty('refusal')
  expect(typeOfFile('a.pdf', bytes('<html><script>'))).toHaveProperty('refusal')
  for (const name of ['a.html', 'a.svg', 'a.exe', 'a.docm', 'a', 'pdf']) {
    expect(typeOfFile(name, bytes('hello')), name).toHaveProperty('refusal')
  }
  expect(typeOfFile('a.txt', bytes('hello\n'))).toEqual({ type: 'text/plain' })
  expect(typeOfFile('a.csv', bytes('a,b\u0000'))).toHaveProperty('refusal')
  expect(typeOfFile('a.txt', new Uint8Array([0xff, 0xfe]))).toHaveProperty('refusal')
  expect(typeOfFile('a.txt', new Uint8Array())).toHaveProperty('refusal')
  const office = bytes('PK\u0003\u0004....[Content_Types].xml....word/document.xml')
  expect(typeOfFile('a.docx', office)).toHaveProperty('type')
  expect(typeOfFile('a.xlsx', office)).toHaveProperty('refusal')
  const macros = bytes(
    'PK\u0003\u0004....[Content_Types].xml....word/document.xml....word/vbaProject.bin'
  )
  expect(typeOfFile('a.docx', macros)).toHaveProperty('refusal')
  expect(typeOfFile('a.zip', office)).toEqual({ type: 'application/zip' })
  expect(mayShowInline('image/png')).toBe(true)
  expect(mayShowInline('text/plain')).toBe(false)
})

test('I8 a name hides nothing and breaks no header', () => {
  expect(cleanName('../../etc/passwd')).toBe('passwd')
  expect(cleanName('C:\\files\\quote.pdf')).toBe('quote.pdf')
  expect(cleanName('invoice\u202efdp.exe\r\n')).toBe('invoicefdp.exe')
  const long = cleanName(`${'a'.repeat(400)}.pdf`)
  expect(long).toHaveLength(180)
  expect(long.endsWith('.pdf')).toBe(true)
  expect(disposition('attachment', 'Prüfung "1".pdf')).toBe(
    `attachment; filename="Pr_fung _1_.pdf"; filename*=UTF-8''Pr%C3%BCfung%20%221%22.pdf`
  )
  expect(fileValue({ ...FILE })).toEqual(FILE)
})
