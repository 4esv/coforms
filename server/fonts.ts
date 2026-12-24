// OU-1: the fonts of the printed page, read once and only when a text needs one.
//
// Figtree is the type face of the interface; Noto Sans holds the letters that it
// lacks, and one file for each further script. All of them are under the SIL Open
// Font License (server/fonts/OFL.txt), which allows them inside a PDF. The files
// are the published ones without the parts that a PDF does not use, packed with
// Brotli. The Han font has the signs of GB 2312, JIS X 0208 and Big5 level 1, the
// Hangul font those of KS X 1001; a rarer sign prints as a question mark.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliDecompressSync } from 'node:zlib'

const read = new Map<string, Uint8Array | undefined>()

/** The bytes of one font, or undefined where the installation has no such file. */
export function readFont(name: string): Uint8Array | undefined {
  if (!read.has(name)) read.set(name, open(name))
  return read.get(name)
}

function open(name: string): Uint8Array | undefined {
  // The build emits `dist/server`, and the image keeps the fonts beside `dist`.
  for (const folder of ['./fonts', '../../server/fonts']) {
    const path = join(fileURLToPath(new URL(folder, import.meta.url)), `${name}.ttf.br`)
    if (existsSync(path)) return brotliDecompressSync(readFileSync(path))
  }
  return undefined
}
