// FM-1, FM-4, FM-8, D5, I4, I6, I8, ADR 0031: the files of a request. The log
// holds what a file is, `{ id, name, size, type, sha256 }`, as the value of its
// field; the content is stored beside the log. The engine decides which value a
// client may put into a file field and who may take a content away. Every
// function is pure (I6): what the store holds comes in as an argument.

import { authorize, type Grant } from './authorize.js'
import { type FlowDefinition, fieldsOf, type JsonValue } from './definition.js'
import type { Instance } from './instance.js'
import {
  type ActorId,
  createOperation,
  type Log,
  type Operation,
  type OperationDeps,
} from './operation.js'

/** The value of a `file` field whose content the server holds. */
export type FileValue = {
  readonly id: string
  readonly name: string
  readonly size: number
  readonly type: string
  readonly sha256: string
}

/** A file as the store knows it: its value, and the field that it was uploaded for. */
export type StoredFile = FileValue & { readonly instanceId: string; readonly field: string }

/** The event of a content that was taken away for good (D5). */
export const FILE_REDACTED = 'file.redacted@1'

const KEYS = ['id', 'name', 'sha256', 'size', 'type'] as const
const MAX_REASON = 1000

/** Read a file value, or undefined when it is anything else, such as the bare name of an old one. */
export function fileValue(value: unknown): FileValue | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { id, name, size, type, sha256 } = value as Record<string, unknown>
  if (Object.keys(value).sort().join() !== KEYS.join()) return undefined
  if (typeof id !== 'string' || id === '' || typeof name !== 'string' || name === '')
    return undefined
  if (typeof type !== 'string' || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    return undefined
  }
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) return undefined
  return { id, name, size, type, sha256 }
}

/** The name of a file for people, whether the value has a content or is only a name. */
export function fileName(value: unknown): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value
  return fileValue(value)?.name
}

/** Whether two values name the same content in the same words. */
export function sameFile(a: unknown, b: unknown): boolean {
  const [one, other] = [fileValue(a), fileValue(b)]
  return one !== undefined && other !== undefined && KEYS.every((key) => one[key] === other[key])
}

/** The keys of every file field of a form. */
export function fileKeys(definition: FlowDefinition): ReadonlySet<string> {
  return new Set(
    definition.steps
      .flatMap(fieldsOf)
      .filter((field) => field.control === 'file')
      .map((field) => field.key)
  )
}

/**
 * The file values of an intent that the store does not know (FM-4, I8). A
 * client may only name a content that was uploaded for this field of this
 * request, in the words of the store: another size, digest or name would make
 * the log and a signature say something that is not true. What the field holds
 * already stays good, and so does a bare name, which never had a content.
 */
export function unknownFiles(
  definition: FlowDefinition,
  instance: Pick<Instance, 'instanceId' | 'values'>,
  values: Readonly<Record<string, unknown>>,
  stored: ReadonlyMap<string, StoredFile>
): readonly { readonly path: string; readonly message: string }[] {
  const keys = fileKeys(definition)
  return Object.entries(values).flatMap(([path, value]) => {
    if (!keys.has(path) || typeof value !== 'object' || value === null) return []
    const file = fileValue(value)
    if (file === undefined) return [{ path, message: 'must be a file that you uploaded' }]
    if (sameFile(file, instance.values?.[path])) return []
    const known = stored.get(file.id)
    const good =
      known !== undefined &&
      known.instanceId === instance.instanceId &&
      known.field === path &&
      KEYS.every((key) => known[key] === file[key])
    return good ? [] : [{ path, message: 'names a file that was not uploaded for this field' }]
  })
}

/** The ids of every file that some values hold. */
export function fileIds(values: Readonly<Record<string, unknown>>): readonly string[] {
  return Object.values(values).flatMap((value) => fileValue(value)?.id ?? [])
}

export type RedactionResult =
  | { readonly accepted: true; readonly operation: Operation }
  | { readonly accepted: false; readonly status: 400 | 403 | 409; readonly reason: string }

/**
 * Take the content of a file away for good (D5, I4). The value, its digest and
 * every signature over it stay on the log, so the history still says that a
 * file was there. It cannot be undone.
 */
export function redactFile(
  instance: Pick<Instance, 'instanceId' | 'values'>,
  field: string,
  reason: string,
  actor: ActorId,
  context: { readonly grants: readonly Grant[]; readonly log: Log },
  deps: OperationDeps
): RedactionResult {
  if (!authorize(context.grants, 'org.redact', 'org')) {
    return refused(403, 'a redaction requires the scope org.redact on org (D5)')
  }
  const said = reason.trim()
  if (said === '' || said.length > MAX_REASON) {
    return refused(400, `a redaction needs a reason of 1 to ${MAX_REASON} characters (D5)`)
  }
  const file = fileValue(instance.values?.[field])
  if (file === undefined) return refused(409, `the field ${field} holds no file with a content`)
  if (isRedacted(context.log, file.id)) return refused(409, 'the file is redacted already')
  return {
    accepted: true,
    operation: createOperation(
      FILE_REDACTED,
      { instanceId: instance.instanceId, field, file: file.id, reason: said },
      deps,
      actor
    ),
  }
}

/** Whether the content of a file was taken away (D5). */
export function isRedacted(log: Log, file: string): boolean {
  return log.some((event) => event.type === FILE_REDACTED && event.payload.file === file)
}

/** The file values that some answers hold, by field. */
export function filesOf(
  values: Readonly<Record<string, JsonValue>>
): readonly { readonly field: string; readonly file: FileValue }[] {
  return Object.entries(values).flatMap(([field, value]) => {
    const file = fileValue(value)
    return file === undefined ? [] : [{ field, file }]
  })
}

/** The files among the answers that a person sees, by field (FM-3, I8). */
export function shownFiles(
  definition: FlowDefinition,
  shown: Readonly<Record<string, JsonValue>>
): ReadonlyMap<string, FileValue> {
  const keys = fileKeys(definition)
  return new Map(
    filesOf(shown).flatMap(({ field, file }) => (keys.has(field) ? [[field, file]] : []))
  )
}

function refused(status: 400 | 403 | 409, reason: string): RedactionResult {
  return { accepted: false, status, reason }
}
