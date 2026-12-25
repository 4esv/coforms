// FM-8, FM-3, FM-4, I6, I8, A9, ADR 0020: signatures. A client sends a mark, a
// typed name or strokes. The engine decides who signed, when, what it meant and
// which values it covers, and each read checks the record against the values
// that the instance holds now. Every function is pure (I6).

import { createHash } from 'node:crypto'
import {
  type Field,
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
  type JsonValue,
} from './definition.js'
import type { Instance } from './instance.js'
import type { ActorId } from './operation.js'
import { evaluateRules } from './rules.js'

/** The box that a drawing's points lie in: 600 wide and 200 high. */
export const SIGNATURE_BOX = { width: 600, height: 200 } as const

/** The limits of a mark. */
export const MAX_STROKES = 64
export const MAX_POINTS = 1200
export const MAX_NAME = 120

/** The shortest line that counts as a drawing, in units of the box: a dot is a slip of the finger. */
const MIN_LENGTH = 40

type Values = Readonly<Record<string, JsonValue>>

/** One list for each stroke: the x and the y of each point in turn. */
export type Strokes = readonly (readonly number[])[]

/** What a client may send: a typed name or a drawing, and nothing about who or when. */
export type SignatureMark =
  | { readonly method: 'typed'; readonly name: string }
  | { readonly method: 'drawn'; readonly strokes: Strokes }

/** One signature as the log records it. */
export type Signature = {
  readonly signer: ActorId
  /** The clock of the engine, in milliseconds. */
  readonly at: number
  readonly step: string
  readonly statement: string
  /** The outcome that the person chose with it; absent for a submit. */
  readonly outcome?: string
  readonly method: 'typed' | 'drawn'
  readonly name?: string
  readonly strokes?: Strokes
  readonly definitionVersion: string
  /** The digest of each field that the signer could see, by key. */
  readonly covers: Readonly<Record<string, string>>
  readonly hash: string
}

/** One signature as a reader sees it, checked again (ADR 0020). */
export type SignatureView = Omit<Signature, 'covers' | 'hash'> & {
  readonly field: string
  readonly label?: string
  readonly state: 'valid' | 'changed'
  readonly changed: readonly { readonly key: string; readonly label?: string }[]
  readonly otherChange?: true
  readonly hash?: string
}

/** What a check found. `changed` is the state; the rest says why. */
export type SignatureCheck = {
  readonly state: 'valid' | 'changed'
  readonly changed: readonly string[]
  /** The form version is not the one that was signed. */
  readonly formChanged: boolean
  /** The record does not match its own hash. */
  readonly recordChanged: boolean
}

/** Read a mark that a client sent, or answer the reason it is refused. */
export function readMark(value: unknown): SignatureMark | string {
  if (!isRecord(value) || Object.keys(value).length !== 1) return EXPECTED
  if ('typed' in value) {
    const name = typeof value.typed === 'string' ? value.typed.trim() : ''
    if (name.length < 2 || name.length > MAX_NAME || HIDDEN.test(name)) {
      return `must be a name of 2 to ${MAX_NAME} characters`
    }
    return { method: 'typed', name }
  }
  if (!('drawn' in value)) return EXPECTED
  const { drawn } = value
  if (!Array.isArray(drawn) || drawn.length === 0) return EXPECTED
  const tooLarge = `is too large: at most ${MAX_STROKES} strokes and ${MAX_POINTS} points`
  if (drawn.length > MAX_STROKES) return tooLarge
  let points = 0
  let length = 0
  for (const stroke of drawn as readonly unknown[]) {
    if (!Array.isArray(stroke) || stroke.length < 4 || stroke.length % 2 !== 0) return EXPECTED
    points += stroke.length / 2
    if (points > MAX_POINTS) return tooLarge
    for (let index = 0; index < stroke.length; index += 1) {
      const limit = index % 2 === 0 ? SIGNATURE_BOX.width : SIGNATURE_BOX.height
      if (!Number.isInteger(stroke[index]) || stroke[index] < 0 || stroke[index] > limit) {
        return EXPECTED
      }
      if (index > 1) length += Math.abs(stroke[index] - stroke[index - 2])
    }
  }
  if (length < MIN_LENGTH) return 'is too short to be a signature'
  return { method: 'drawn', strokes: drawn.map((stroke: number[]) => [...stroke]) }
}

/** Control and bidirectional characters could show another name; the two joiners belong to names. */
export const HIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/u

const EXPECTED =
  'must be { "typed": name } or { "drawn": strokes }, with whole numbers inside 600 by 200'

/** The signature fields of a step. */
export function signatureFields(step: FlowStep): readonly Field[] {
  return fieldsOf(step).filter((field) => field.control === 'signature')
}

/** The keys that any step of the flow signs, so that a draft cannot carry one (ADR 0020). */
export function signatureKeys(definition: FlowDefinition): ReadonlySet<string> {
  return new Set(definition.steps.flatMap(signatureFields).map((field) => field.key))
}

/** Take the marks of a step's signature fields out of the values that a client sent. */
export function splitMarks(
  step: FlowStep,
  values: Values
): { readonly plain: Values; readonly marks: Values } {
  const keys = new Set(signatureFields(step).map((field) => field.key))
  const entries = Object.entries(values)
  return {
    plain: Object.fromEntries(entries.filter(([key]) => !keys.has(key))),
    marks: Object.fromEntries(entries.filter(([key]) => keys.has(key))),
  }
}

/**
 * Sign the marks of one completion or submit. `instance` holds the values as
 * the completion leaves them, and the marks have passed `readMark`. A caller
 * without a signed-in person cannot sign (ID-2).
 */
export function signMarks(
  instance: Instance,
  step: FlowStep,
  marks: Values,
  signer: ActorId | undefined,
  at: number,
  outcome?: string,
  /** Whose view of the step the signer has, when they stand in for somebody (AS-8). */
  seenAs: ActorId | undefined = signer
): Readonly<Record<string, Signature>> {
  const keys = Object.keys(marks)
  if (keys.length === 0) return {}
  if (signer === undefined || signer === '') {
    throw new Error('signature: only a signed-in person can sign (FM-8, ID-2)')
  }
  const seen = visibleFields(instance, step, seenAs ?? signer)
  const covers = Object.fromEntries(
    seen
      .filter((field) => !keys.includes(field.key))
      .map((field) => [field.key, digestOf(instance, field.key)])
      .sort(([a], [b]) => (a < b ? -1 : 1))
  )
  return Object.fromEntries(
    signatureFields(step)
      .filter((field) => keys.includes(field.key))
      .map((field) => {
        const mark = readMark(marks[field.key])
        if (typeof mark === 'string') throw new Error(`signature: ${field.key} ${mark} (FM-8)`)
        const record: Omit<Signature, 'hash'> = {
          signer,
          at,
          step: step.key,
          statement: field.statement ?? field.label ?? step.key,
          ...(outcome === undefined ? {} : { outcome }),
          ...mark,
          definitionVersion: instance.definitionVersion,
          covers,
        }
        return [field.key, { ...record, hash: hashOf(instance, field.key, record) }]
      })
  )
}

/** Check one signature against the values that the instance holds now. */
export function checkSignature(
  instance: Instance,
  field: string,
  signature: Signature
): SignatureCheck {
  const { hash, ...record } = signature
  const changed = Object.keys(signature.covers).filter(
    (key) => digestOf(instance, key) !== signature.covers[key]
  )
  const formChanged = instance.definitionVersion !== signature.definitionVersion
  const recordChanged = hashOf(instance, field, record) !== hash
  const valid = changed.length === 0 && !formChanged && !recordChanged
  return { state: valid ? 'valid' : 'changed', changed, formChanged, recordChanged }
}

/**
 * Why a required signature is still missing, or undefined when the one that
 * the instance holds stands: valid, on this step, and made by the person who
 * completes it. A takeover or a reassignment therefore never carries one over.
 */
export function missingSignature(
  instance: Instance,
  step: string,
  field: string,
  actor: ActorId
): string | undefined {
  const held = instance.signatures?.[field]
  if (held === undefined) return 'is required'
  if (held.signer !== actor || held.step !== step) return 'needs your own signature'
  return checkSignature(instance, field, held).state === 'valid'
    ? undefined
    : 'needs a new signature: something changed after it'
}

/**
 * The signatures of an instance as one actor may read them (FM-3, I8). A step
 * hides from the reader what it hides from them in the form, and `reads` says
 * which fields the reader has at all (ADR 0021).
 */
export function signatureViews(
  actor: ActorId,
  instance: Instance,
  definition: FlowDefinition,
  reads: (key: string) => boolean
): readonly SignatureView[] {
  const held = instance.signatures
  if (held === undefined) return []
  return definition.steps.flatMap((step) =>
    signatureFields(step).flatMap((field): readonly SignatureView[] => {
      const signature = held[field.key]
      if (signature === undefined || signature.step !== step.key || !reads(field.key)) return []
      const visible = visibleOrNone(instance, step, actor)?.filter((entry) => reads(entry.key))
      if (visible !== undefined && !visible.some((entry) => entry.key === field.key)) return []
      const shown = new Map((visible ?? []).map((entry) => [entry.key, entry]))
      const check = checkSignature(instance, field.key, signature)
      const { covers, hash, ...record } = signature
      const named = [...shown.values()].filter((entry) => check.changed.includes(entry.key))
      const other = check.formChanged || check.recordChanged || named.length < check.changed.length
      return [
        {
          field: field.key,
          ...(field.label === undefined ? {} : { label: field.label }),
          ...record,
          ...(Object.keys(covers).every((key) => shown.has(key)) ? { hash } : {}),
          state: check.state,
          changed: named.map((entry) => ({
            key: entry.key,
            ...(entry.label === undefined ? {} : { label: entry.label }),
          })),
          ...(other ? { otherChange: true as const } : {}),
        },
      ]
    })
  )
}

/** Merge the signatures that an event records over those the instance holds. */
export function withSignatures<T extends Instance>(instance: T, made: unknown): T {
  if (!isRecord(made) || Object.keys(made).length === 0) return instance
  const signatures = made as Readonly<Record<string, Signature>>
  return { ...instance, signatures: { ...instance.signatures, ...signatures } }
}

/** The fields that a person sees on a step, after its rules, that can hold an answer. */
function visibleFields(instance: Instance, step: FlowStep, actor: ActorId): readonly Field[] {
  const state = evaluateRules(step, instance.values ?? {}, actor)
  return fieldsOf(step).filter(
    ({ key, control }) =>
      control !== 'static' && state.fields[key]?.visible === true && !state.fields[key].skipped
  )
}

/** The same, or undefined when a rule gives no answer: a read then names no field. */
function visibleOrNone(
  instance: Instance,
  step: FlowStep,
  actor: ActorId
): readonly Field[] | undefined {
  try {
    return visibleFields(instance, step, actor)
  } catch {
    return undefined
  }
}

/** The digest of one answer. A signature is covered by its hash. No answer and a blank one are the same. */
export function digestOf(instance: Instance, key: string): string {
  const signature = instance.signatures?.[key]
  const values = instance.values ?? {}
  const value: JsonValue | undefined =
    signature !== undefined
      ? { signature: signature.hash }
      : Object.hasOwn(values, key)
        ? values[key]
        : undefined
  const empty =
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  return sha256(empty ? { field: key } : { field: key, value })
}

function hashOf(instance: Instance, field: string, record: Omit<Signature, 'hash'>): string {
  return sha256({ format: 1, instanceId: instance.instanceId ?? '', field, ...record })
}

function sha256(value: JsonValue): string {
  return createHash('sha256').update(canonicalText(value)).digest('hex')
}

/** Canonical JSON: object keys sorted by code unit, no white space. */
export function canonicalText(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(',')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const object = value as Readonly<Record<string, JsonValue>>
  const parts = Object.keys(object)
    .filter((key) => object[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalText(object[key])}`)
  return `{${parts.join(',')}}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
