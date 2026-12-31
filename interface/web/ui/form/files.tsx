// The one seam between a file field and the server: where the bytes of a chosen
// file go, and the address that opens one. A form without it keeps names only.

import { createContext, type ReactNode, useContext, useMemo } from 'react'
import type { JsonValue } from '../../../app/form.js'
import { type FileValue, type Limits, readFileUrl, uploadFile } from '../../../client/client.js'
import { problemOf } from '../../lib/errors.js'

export interface Files {
  /** Send a file for a field. Answers the value of the field, or throws a Problem. */
  readonly send: (field: string, file: File) => Promise<FileValue>
  readonly url: (field: string) => string
  /** Say that a file is on its way or did not arrive; undefined when the field is at rest. */
  readonly tell?: ((field: string, state: UploadState) => void) | undefined
}
export type UploadState = 'sending' | 'failed' | undefined

const FilesContext = createContext<Files | undefined>(undefined)
export const useFiles = (): Files | undefined => useContext(FilesContext)

/** Where the files of one request go. `ready` makes a draft exist before its first file. */
export function FilesOf(props: {
  readonly instanceId: string
  readonly ready?: () => Promise<unknown>
  /** Hears how each upload stands, for a form that must not go out without its file. */
  readonly onUpload?: Files['tell']
  readonly children: ReactNode
}): ReactNode {
  const { instanceId, ready, onUpload } = props
  const files = useMemo<Files>(
    () => ({
      send: async (field, file) => {
        try {
          await ready?.()
          return await uploadFile(file, instanceId, field, file.name)
        } catch (error: unknown) {
          throw problemOf(error)
        }
      },
      url: (field) => readFileUrl(instanceId, field, true),
      tell: onUpload,
    }),
    [instanceId, ready, onUpload]
  )
  return <FilesContext value={files}>{props.children}</FilesContext>
}

/** A stored file: its name, and its size and type when the server holds the content. */
export function fileOf(value: JsonValue | undefined):
  | {
      readonly name: string
      readonly size?: number
      readonly stored: boolean
    }
  | undefined {
  if (typeof value === 'string') return value === '' ? undefined : { name: value, stored: false }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { name, size, id } = value as { name?: unknown; size?: unknown; id?: unknown }
  if (typeof name !== 'string') return undefined
  return {
    name,
    ...(typeof size === 'number' ? { size } : {}),
    stored: typeof id === 'string',
  }
}

const KINDS: readonly (readonly [string, RegExp])[] = [
  ['PDF', /pdf$/],
  ['picture', /^image\//],
  ['text', /^text\//],
  ['Office document', /msword|ms-|officedocument|opendocument/],
  ['zip', /zip$/],
]

/** What the server takes, before somebody chooses a file: "PDF or picture, up to 20 MB." */
export function takes(limits: Limits): string {
  const names = KINDS.filter(([, type]) => limits.fileTypes.some((each) => type.test(each))).map(
    ([name]) => name
  )
  const kinds = [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' or ')
  const size = (limits.fileBytes / 1024 / 1024).toLocaleString(undefined, {
    maximumFractionDigits: 1,
  })
  return `${kinds === '' ? 'A file' : kinds}, up to ${size} MB.`
}

/** "48 KB", "1.2 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  const [value, unit] = bytes < 1_000_000 ? [bytes / 1000, 'KB'] : [bytes / 1_000_000, 'MB']
  return `${value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 })} ${unit}`
}
