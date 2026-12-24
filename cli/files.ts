// FM-1, DX-3, I8, ADR 0031: the files of a request from the terminal. A value
// that starts with `@` names a file on this machine: it is uploaded first, and
// the field gets what the server answered.

import { createWriteStream, existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import {
  type InstanceField,
  listFiles,
  type RequestFile,
  readFileUrl,
  uploadFile,
} from '../interface/client/client.js'

/** Upload each `@path` of a file field and put the value of the file in its place. */
export async function withUploads(
  instanceId: string,
  fields: readonly InstanceField[],
  values: Readonly<Record<string, unknown>>,
  cwd: string
): Promise<Record<string, unknown>> {
  const files = new Set(fields.filter(({ control }) => control === 'file').map(({ key }) => key))
  const sent: Record<string, unknown> = { ...values }
  for (const [key, value] of Object.entries(values)) {
    if (!files.has(key) || typeof value !== 'string' || !value.startsWith('@')) continue
    const path = resolve(cwd, value.slice(1))
    let bytes: Buffer
    try {
      bytes = readFileSync(path)
    } catch {
      throw new Error(`--set: cannot read the file ${path} for ${key}`)
    }
    sent[key] = await uploadFile(new Blob([new Uint8Array(bytes)]), instanceId, key, basename(path))
  }
  return sent
}

/** Save the file of one field and answer where it is. It never writes over a file. */
export async function download(
  instanceId: string,
  field: string,
  token: string,
  output: string | undefined,
  cwd: string
): Promise<{ readonly path: string; readonly file: RequestFile }> {
  const { items } = await listFiles(instanceId)
  const file = items.find((item) => item.field === field)
  if (file === undefined) {
    const known = items.map((item) => item.field).join(', ') || 'none'
    throw new Error(`the field ${field} shows you no file; the fields with a file are ${known}`)
  }
  // The name came from another person, so only its last part counts.
  const path = output === undefined ? join(cwd, basename(file.file.name)) : resolve(cwd, output)
  if (existsSync(path)) throw new Error(`${path} exists already; name another file with --output`)
  const response = await fetch(readFileUrl(instanceId, field), {
    headers: { authorization: `Bearer ${token}` },
  })
  if (!response.ok || response.body === null) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(error ?? `the download failed: ${response.status}`)
  }
  await pipeline(
    Readable.fromWeb(response.body as ReadableStream),
    createWriteStream(path, { flags: 'wx' })
  )
  return { path, file }
}

export function filesText(items: readonly RequestFile[]): string {
  return (
    items
      .map(
        ({ field, file, content }) =>
          `${field}  ${file.name}  ${file.type}  ${file.size} bytes  sha256 ${file.sha256}` +
          (content === 'available' ? '' : '  content removed')
      )
      .join('\n') || 'no files'
  )
}
