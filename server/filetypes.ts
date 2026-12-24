// FM-1, I8, ADR 0031: what a file is, read from its content. A name and a
// header are what a sender says; the first bytes are what a reader's machine
// will open. A type that is not here is not taken, and a name that says
// something else than the content is refused.

type Kind = { readonly type: string; readonly extensions: readonly string[] }

const OFFICE = 'application/vnd.openxmlformats-officedocument'
const OPEN = 'application/vnd.oasis.opendocument'

/** Every type that the server takes, with the endings that its name may have. */
export const FILE_KINDS = [
  { type: 'application/pdf', extensions: ['.pdf'] },
  { type: 'image/png', extensions: ['.png'] },
  { type: 'image/jpeg', extensions: ['.jpg', '.jpeg'] },
  { type: 'image/gif', extensions: ['.gif'] },
  { type: 'image/webp', extensions: ['.webp'] },
  { type: 'image/tiff', extensions: ['.tif', '.tiff'] },
  { type: 'text/plain', extensions: ['.txt'] },
  { type: 'text/csv', extensions: ['.csv'] },
  { type: `${OFFICE}.wordprocessingml.document`, extensions: ['.docx'] },
  { type: `${OFFICE}.spreadsheetml.sheet`, extensions: ['.xlsx'] },
  { type: `${OFFICE}.presentationml.presentation`, extensions: ['.pptx'] },
  { type: 'application/msword', extensions: ['.doc'] },
  { type: 'application/vnd.ms-excel', extensions: ['.xls'] },
  { type: 'application/vnd.ms-powerpoint', extensions: ['.ppt'] },
  { type: `${OPEN}.text`, extensions: ['.odt'] },
  { type: `${OPEN}.spreadsheet`, extensions: ['.ods'] },
  { type: `${OPEN}.presentation`, extensions: ['.odp'] },
  { type: 'application/zip', extensions: ['.zip'] },
] as const satisfies readonly Kind[]

/** The types that a browser may show on the page: no script runs in one of them. */
const SHOWN: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
])

export function mayShowInline(type: string): boolean {
  return SHOWN.has(type)
}

/** The type of a content whose name ends as the type does, or why it is not taken. */
export function typeOfFile(
  name: string,
  bytes: Uint8Array
): { readonly type: string } | { readonly refusal: string } {
  if (bytes.length === 0) return { refusal: 'the file is empty' }
  const ending = /\.[a-z0-9]{1,8}$/.exec(name.toLowerCase())?.[0] ?? ''
  const kind = FILE_KINDS.find(({ extensions }) =>
    (extensions as readonly string[]).includes(ending)
  )
  if (kind === undefined) {
    const known = FILE_KINDS.flatMap(({ extensions }) => extensions).join(', ')
    return { refusal: `files of this type are not taken; the name ends in one of ${known}` }
  }
  return contentIs(kind.type, bytes)
    ? { type: kind.type }
    : { refusal: `the content of ${name} is not what its name says` }
}

function contentIs(type: string, bytes: Uint8Array): boolean {
  const starts = (...expected: readonly number[]) =>
    expected.every((byte, index) => bytes[index] === byte)
  const ascii = (from: number, text: string) =>
    [...text].every((letter, index) => bytes[from + index] === letter.charCodeAt(0))
  const zip = starts(0x50, 0x4b, 0x03, 0x04)
  switch (type) {
    case 'application/pdf':
      return ascii(0, '%PDF-')
    case 'image/png':
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    case 'image/jpeg':
      return starts(0xff, 0xd8, 0xff)
    case 'image/gif':
      return ascii(0, 'GIF87a') || ascii(0, 'GIF89a')
    case 'image/webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP')
    case 'image/tiff':
      return starts(0x49, 0x49, 0x2a, 0) || starts(0x4d, 0x4d, 0, 0x2a)
    case 'text/plain':
    case 'text/csv':
      return isText(bytes)
    case 'application/msword':
    case 'application/vnd.ms-excel':
    case 'application/vnd.ms-powerpoint':
      return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)
    case 'application/zip':
      return zip || starts(0x50, 0x4b, 0x05, 0x06)
    default: {
      if (!zip) return false
      if (type.startsWith(OPEN)) return ascii(30, `mimetype${type}`)
      const folder = type.includes('wordprocessing')
        ? 'word/'
        : type.includes('spreadsheet')
          ? 'xl/'
          : 'ppt/'
      // The names of the parts stand in the file as they are, whatever is packed behind them.
      const names = new TextDecoder('latin1').decode(bytes)
      return (
        names.includes('[Content_Types].xml') &&
        names.includes(folder) &&
        // The part that holds macros: such a document has another ending, and this one hides it.
        !names.includes('vbaProject.bin')
      )
    }
  }
}

/** Text is UTF-8 without the bytes that only a program would write. */
function isText(bytes: Uint8Array): boolean {
  if (bytes.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13 && byte !== 12)) {
    return false
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

const MAX_NAME = 180

/** The name to keep: the last part of a path, with nothing that hides or breaks a line. */
export function cleanName(name: string): string {
  const last = name.split(/[/\\]/).at(-1) ?? ''
  const plain = last
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  const letters = [...plain]
  if (letters.length <= MAX_NAME) return plain
  const ending = /\.[A-Za-z0-9]{1,8}$/.exec(plain)?.[0] ?? ''
  return `${letters.slice(0, MAX_NAME - ending.length).join('')}${ending}`
}

/** The header that names a download, also for a name that is not ASCII (RFC 6266). */
export function disposition(kind: 'attachment' | 'inline', name: string): string {
  const plain = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_')
  const full = encodeURIComponent(name).replace(
    /['()*]/g,
    (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${kind}; filename="${plain}"; filename*=UTF-8''${full}`
}
