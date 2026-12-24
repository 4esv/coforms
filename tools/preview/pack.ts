// The browser edition: the files of a PostgreSQL data directory, as a packed
// snapshot and as pages. PostgreSQL writes in pages of 8 KB, the template
// databases repeat most pages of the real one, and much of the write-ahead log
// is zeros, so a pack holds each page once. The same pages tell what a save
// writes: only those that differ from the ones before (saved.ts).

export const PAGE = 8192

/** The files under a folder by path, with `null` for a folder. */
export type Tree = Map<string, Uint8Array | null>

const pagesOf = (size: number): number => Math.ceil(size / PAGE)

/** The page of a file, whole and with zeros after the end of the file. */
export function pageAt(bytes: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const page = new Uint8Array(PAGE)
  page.set(bytes.subarray(index * PAGE, (index + 1) * PAGE))
  return page
}

/** The digest of a page that holds only zeros. */
export const ZERO = 0

/** A number of 53 bits that names the content of a page. */
export function digest(page: Uint8Array<ArrayBuffer>): number {
  const words = new Uint32Array(page.buffer, page.byteOffset, PAGE / 4)
  let any = 0
  let a = 0x9e3779b1
  let b = 0x85ebca77
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at]
    any |= word
    a = Math.imul(a ^ word, 0x9e3779b1)
    a ^= a >>> 15
    b = Math.imul(b + word, 0xc2b2ae35)
    b ^= b >>> 13
  }
  if (any === 0) return ZERO
  return ((a >>> 0) & 0x1fffff) * 2 ** 32 + (b >>> 0) || 1
}

/** The digest of each page of each file. */
export type Digests = Map<string, number[]>

export function digests(tree: Tree): Digests {
  const all: Digests = new Map()
  for (const [path, bytes] of tree) {
    if (bytes === null) continue
    all.set(
      path,
      Array.from({ length: pagesOf(bytes.length) }, (_, index) => digest(pageAt(bytes, index)))
    )
  }
  return all
}

type Index = readonly (readonly [path: string, size: number, pages: readonly number[]])[]

/** Write a tree as one array of bytes with every page once. */
export function pack(tree: Tree): Uint8Array<ArrayBuffer> {
  const known = new Map<number, number>([[ZERO, 0]])
  const pages: Uint8Array[] = []
  const index: Index = [...tree].map(([path, bytes]) => {
    if (bytes === null) return [path, -1, []]
    const numbers = Array.from({ length: pagesOf(bytes.length) }, (_, at) => {
      const page = pageAt(bytes, at)
      const name = digest(page)
      const before = known.get(name)
      if (before !== undefined) return before
      known.set(name, pages.push(page))
      return pages.length
    })
    return [path, bytes.length, numbers]
  })
  const head = new TextEncoder().encode(JSON.stringify(index))
  const start = Math.ceil((head.length + 4) / PAGE) * PAGE
  const packed = new Uint8Array(start + pages.length * PAGE)
  new DataView(packed.buffer).setUint32(0, head.length)
  packed.set(head, 4)
  for (const [at, page] of pages.entries()) packed.set(page, start + at * PAGE)
  return packed
}

/** Read what `pack` wrote, with the digest of every page. */
export function unpack(packed: Uint8Array<ArrayBuffer>): { tree: Tree; digests: Digests } {
  const length = new DataView(packed.buffer, packed.byteOffset).getUint32(0)
  const index = JSON.parse(new TextDecoder().decode(packed.subarray(4, 4 + length))) as Index
  const start = Math.ceil((length + 4) / PAGE) * PAGE
  const page = (number: number) =>
    packed.subarray(start + (number - 1) * PAGE, start + number * PAGE)
  const names = [ZERO]
  for (let at = 1; start + at * PAGE <= packed.length; at += 1) names.push(digest(page(at)))
  const tree: Tree = new Map()
  const all: Digests = new Map()
  for (const [path, size, numbers] of index) {
    if (size < 0) {
      tree.set(path, null)
      continue
    }
    const bytes = new Uint8Array(size)
    for (const [at, number] of numbers.entries()) {
      if (number > 0) bytes.set(page(number).subarray(0, size - at * PAGE), at * PAGE)
    }
    tree.set(path, bytes)
    all.set(
      path,
      numbers.map((number) => names[number])
    )
  }
  return { tree, digests: all }
}

/** The part of Emscripten's file system that reads and writes a tree. */
export type FileSystem = {
  readdir(path: string): string[]
  lookupPath(path: string): {
    readonly node: {
      readonly mode: number
      readonly mtime: number | Date
      readonly contents: Uint8Array
      readonly usedBytes: number
    }
  }
  isDir(mode: number): boolean
  mkdirTree(path: string): void
  writeFile(path: string, bytes: Uint8Array, options: { readonly canOwn: boolean }): void
  chmod(path: string, mode: number): void
}

/** The files under a folder as they are, not a copy, and when each one was last written. */
export function readTree(
  fs: FileSystem,
  root: string
): { tree: Tree; written: Map<string, number> } {
  const tree: Tree = new Map()
  const written = new Map<string, number>()
  const walk = (folder: string): void => {
    for (const name of fs.readdir(root + folder)) {
      if (name === '.' || name === '..') continue
      const path = `${folder}/${name}`
      const { node } = fs.lookupPath(root + path)
      if (fs.isDir(node.mode)) {
        tree.set(path, null)
        walk(path)
        continue
      }
      tree.set(
        path,
        node.usedBytes === 0 ? new Uint8Array() : node.contents.subarray(0, node.usedBytes)
      )
      written.set(path, Number(node.mtime))
    }
  }
  walk('')
  return { tree, written }
}

export function writeTree(fs: FileSystem, root: string, tree: Tree): void {
  fs.mkdirTree(root)
  for (const [path, bytes] of tree) if (bytes === null) fs.mkdirTree(root + path)
  for (const [path, bytes] of tree) {
    if (bytes !== null) fs.writeFile(root + path, bytes, { canOwn: true })
  }
  fs.chmod(root, 0o700)
}
