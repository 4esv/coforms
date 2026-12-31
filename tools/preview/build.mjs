// Build the browser edition: the real server on PGlite and the interface, as a
// folder of files that runs in a page with nothing hosted.
//
//   node tools/preview/build.mjs [--out <folder>] [--pglite <folder>] [--binary-type wasm|text]
//     [--base <path>]
//
// PGlite is a tool of this build and not a dependency of CoForms: install
// `@electric-sql/pglite` in a folder of its own and name it with `--pglite` or
// COFORMS_PGLITE. `--binary-type text` ships the binary files as base64 text,
// for a host that serves no binary file.
//
// The files name each other by relative path, so the folder works under any path
// of a static host. `--base /demo/` also writes that path into the pages, for a
// host that serves `/demo` without the last slash.

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Worker } from 'node:worker_threads'
import { brotliDecompressSync, gzipSync } from 'node:zlib'
import { build } from 'vite'
import { record } from './record.mjs'

// The people of the demo work by the clock of their organization (worker.ts), wherever this runs.
process.env.TZ = 'America/New_York'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: join(root, 'preview-site') },
    pglite: { type: 'string', default: process.env.COFORMS_PGLITE ?? join(here, 'node_modules') },
    'binary-type': { type: 'string', default: 'wasm' },
    base: { type: 'string' },
    'no-minify': { type: 'boolean', default: false },
  },
})
if (values.base !== undefined && !/^\/([\w.~-]+\/)*$/.test(values.base)) {
  throw new Error('preview: --base is a path that starts and ends with a slash, such as /demo/')
}
const out = resolve(values.out)
const shim = (name) => join(here, 'shims', name)
const pglite = dirname(
  createRequire(join(resolve(values.pglite), 'package.json')).resolve('@electric-sql/pglite')
)

/** The modules at the edges of the server, and what stands in for each one in a page. */
const REPLACED = {
  '@electric-sql/pglite': join(pglite, 'index.js'),
  pg: shim('pg.ts'),
  nodemailer: shim('nodemailer.ts'),
  pdfkit: shim('pdfkit.mjs'),
  'node:crypto': shim('crypto.ts'),
  'node:buffer': shim('buffer.ts'),
}
for (const name of [...['fs', 'fs/promises', 'path', 'url', 'timers/promises', 'module', 'util']]) {
  REPLACED[name] = shim('node.ts')
  REPLACED[`node:${name}`] = shim('node.ts')
}

/** Packages that only a hosted server uses: a call of one says so. */
const ABSENT = {
  'openid-client':
    'allowInsecureRequests authorizationCodeGrant buildAuthorizationUrl calculatePKCECodeChallenge ClientSecretPost customFetch discovery fetchUserInfo randomPKCECodeVerifier randomState skipSubjectCheck',
  '@hono/node-server': 'serve',
  ws: 'WebSocketServer',
}

/** The files that the server reads from its own folder: the migrations and the version. */
function embeddedFiles() {
  const files = { '/coforms/package.json': readFileSync(join(root, 'package.json'), 'utf8') }
  const migrations = join(root, 'server/migrations')
  for (const name of readdirSync(migrations).filter((each) => each.endsWith('.sql'))) {
    files[`/coforms/server/migrations/${name}`] = readFileSync(join(migrations, name), 'utf8')
  }
  return files
}

/** What `virtual:` modules answer; the build fills in the names of the files it wrote. */
const virtual = {
  files: `export default ${JSON.stringify(embeddedFiles())}`,
  none: 'export {}',
  fonts: `export default ${JSON.stringify(
    Object.fromEntries(
      ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf'].map((name) => [
        name,
        readFileSync(join(root, 'node_modules/pdfjs-dist/standard_fonts', name), 'base64'),
      ])
    )
  )}`,
  rules: rules(),
}

/** The sandbox of the TypeScript rules (#296) with its WebAssembly, or nothing before it exists. */
function rules() {
  const sandbox = join(root, 'engine/sandbox.ts')
  if (!existsSync(sandbox)) return 'export const wasm = undefined, loadSandbox = undefined'
  const wasm = createRequire(sandbox).resolve('@jitl/quickjs-wasmfile-release-sync/wasm')
  const packed = gzipSync(readFileSync(wasm), { level: 9 }).toString('base64')
  return `export const wasm = "${packed}"\nexport { loadSandbox } from ${JSON.stringify(sandbox)}`
}

/** Put the shims in place of what a page does not have. */
const page = {
  name: 'coforms-preview',
  enforce: 'pre',
  resolveId(id, importer) {
    if (id === 'pdfkit' && importer === shim('pdfkit.mjs')) return null
    if (Object.hasOwn(REPLACED, id)) return REPLACED[id]
    if (Object.hasOwn(ABSENT, id) || id.startsWith('virtual:')) return `\0${id}`
    // A database on Node's disk or in the browser's private files is not used.
    if (/\/fs\/(nodefs|opfs-ahp)\.js$/.test(id)) return '\0virtual:none'
    if (/^\.\/(static|sql|egress)\.js$/.test(id) && importer?.startsWith(join(root, 'server'))) {
      return shim('node.ts')
    }
    if (id === './fonts.js' && importer?.startsWith(join(root, 'server'))) {
      return shim('fonts.ts')
    }
    if (id === './egress.js' && importer?.startsWith(join(root, 'server'))) {
      return shim('egress.ts')
    }
    return null
  },
  load(id) {
    if (id.startsWith('\0virtual:')) return virtual[id.slice('\0virtual:'.length)]
    const names = id.startsWith('\0') ? ABSENT[id.slice(1)] : undefined
    if (names === undefined) return null
    const lines = names.split(' ').map((name) => `export { unavailable as ${name} }`)
    return `import { unavailable } from ${JSON.stringify(shim('node.ts'))}\n${lines.join('\n')}`
  },
  transform(code, id) {
    if (!code.includes('import.meta.url')) return null
    const url = id.startsWith(root) ? `file:///coforms/${relative(root, id)}` : 'file:///pglite/'
    return code.replaceAll('import.meta.url', JSON.stringify(url))
  },
}

/** The interface as it is, in a frame that keeps its own address. */
const device = {
  name: 'coforms-device',
  enforce: 'pre',
  resolveId(id) {
    if (id === 'virtual:interface') return join(root, 'interface/web/main.tsx')
    return id.startsWith('virtual:') ? `\0${id}` : null
  },
  load(id) {
    if (id === '\0virtual:libraries') {
      return "import 'react-dom/client'\nimport '@astryxdesign/core/theme'"
    }
    return id.startsWith('\0virtual:') ? virtual[id.slice('\0virtual:'.length)] : null
  },
  transform(code, id) {
    if (!id.startsWith(join(root, 'interface'))) return null
    if (id === join(root, 'interface/web/screens/email/words.ts')) return keptWords(code)
    return code
      .replaceAll(/\b(?:window|globalThis)\.location\b/g, 'location')
      .replaceAll(/(["'])\/assets\//g, '$1./assets/')
  },
}

/** The list of email says what is true here: the outbox of the page keeps it and nothing is sent. */
function keptWords(code) {
  const kept = code
    .replace(/label: 'Sent', tone: 'success'/, "label: 'Kept, not sent', tone: 'neutral'")
    .replace("label: 'Sending is off'", "label: 'Not sent'")
  if (kept.split('ot sent').length !== 3) throw new Error('preview: the words of email changed')
  return kept
}

/** Bundle one entry into one classic script, with some globals bound to a module. */
async function bundle(entry, file, inject = {}) {
  await build({
    root: here,
    configFile: false,
    logLevel: 'warn',
    plugins: [page],
    build: {
      outDir: out,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: !values['no-minify'],
      target: 'es2022',
      modulePreload: false,
      chunkSizeWarningLimit: 4000,
      reportCompressedSize: false,
      rolldownOptions: {
        input: join(here, entry),
        transform: { inject },
        // PGlite and Emscripten carry code for other hosts that never runs here.
        checks: { eval: false, emptyImportMeta: false },
        output: { format: 'iife', entryFileNames: file, codeSplitting: false },
      },
    },
  })
}

/** Bind each global name to an export of a module. */
const bound = (path, names) => Object.fromEntries(names.map((name) => [name, [path, name]]))

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
await bundle('worker.ts', 'server.js', {
  ...bound(shim('buffer.ts'), ['Buffer']),
  ...bound(shim('node.ts'), ['process']),
  ...bound(shim('response.ts'), ['Response']),
  ...bound(shim('request.ts'), ['Request']),
})

const packed = values['binary-type'] === 'text'
const hash = createHash('sha256')
/** Write one binary file, compressed, in the form that the host can serve, and answer how the page reads it. */
function binary(name, bytes) {
  const file = packed ? `${name}.txt` : `${name}.wasm`
  const content = packed ? Buffer.from(bytes).toString('base64') : bytes
  writeFileSync(join(out, file), content)
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
  hash.update(digest)
  return { name: file, bytes: content.length, packed, key: `${name}-${digest}` }
}
const small = (bytes) => gzipSync(bytes, { level: 9 })
const wasm = small(readFileSync(join(pglite, 'pglite.wasm')))
const demo = await demoDatabase()
const site = {
  server: binary('server', small(readFileSync(join(out, 'server.js')))),
  postgres: binary('postgres', wasm),
  data: binary('postgres-files', small(runtimeFiles())),
  snapshot: binary('database', small(demo.snapshot)),
}
const fonts = binary('printed-fonts', small(printedFonts()))
const first = binary('first-page', small(JSON.stringify(demo.first)))
virtual.site = `export const at = ${demo.at}, control = ${JSON.stringify(demo.control)}
export const organization = ${JSON.stringify(demo.organization)}
export const build = ${JSON.stringify(hash.digest('hex').slice(0, 12))}
export const version = ${JSON.stringify(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version)}
export const fonts = ${JSON.stringify(fonts)}
export const first = ${JSON.stringify(first)}
export default ${JSON.stringify(site)}`
await bundle('pdf.ts', 'pdf.js')
await pages()

/**
 * The two pages, as interface/web/vite.config.ts builds the interface: index.html
 * is the page around the devices, and app.html is the interface in one of them
 * (device.ts). They share the files of the library.
 */
async function pages() {
  const web = join(root, 'interface/web')
  await build({
    root: here,
    base: './',
    publicDir: join(web, 'public'),
    configFile: false,
    logLevel: 'warn',
    oxc: { jsx: { runtime: 'automatic' } },
    define: { __DEV_PAGES__: 'false' },
    plugins: [device],
    build: {
      outDir: out,
      emptyOutDir: false,
      assetsInlineLimit: 0,
      minify: !values['no-minify'],
      target: 'es2022',
      modulePreload: { polyfill: false },
      chunkSizeWarningLimit: 4000,
      reportCompressedSize: false,
      rolldownOptions: {
        input: [join(here, 'index.html'), join(here, 'app.html')],
        // `location` is the one global that frame.ts cannot replace in the window.
        transform: { inject: { location: [join(here, 'frame.ts'), 'location'] } },
        onwarn: (warning, warn) => {
          if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning)
        },
        output: {
          // As the interface builds them (interface/web/vite.config.ts). The first script needs
          // only React, so the server starts to load beside the library and not after it.
          codeSplitting: {
            groups: [
              {
                name: 'react',
                test: /\/node_modules\/(?:react|react-dom|scheduler)\/|vite\/preload-helper/,
                priority: 2,
              },
              { name: 'library', test: /\/node_modules\//, priority: 1 },
            ],
          },
        },
      },
    },
  })
}

/** The fonts of a PDF for Latin letters (server/fonts), which the page downloads with its first PDF. */
function printedFonts() {
  return JSON.stringify(
    Object.fromEntries(
      ['Figtree-Regular', 'Figtree-SemiBold'].map((name) => {
        const packed = readFileSync(join(root, 'server/fonts', `${name}.ttf.br`))
        return [name, brotliDecompressSync(packed).toString('base64')]
      })
    )
  )
}

/**
 * PostgreSQL's own files without what only `initdb`, a text search, an ICU
 * collation or another encoding reads: about two thirds of them. PGlite finds a
 * file by its place in one array, so a file that is left out becomes zeros.
 */
function runtimeFiles() {
  const bytes = Buffer.from(readFileSync(join(pglite, 'pglite.data')))
  const unused =
    /\/(pgxs|tsearch_data|coll)\/|\/(utf8_and_\w+|dict_snowball|libpqwalreceiver)\.so$|\/postgresql\/[\w.]+\.(bki|sql|txt|sample)$/
  let list
  for (const name of readdirSync(pglite).filter((each) => each.endsWith('.js'))) {
    list ??= /\bfiles:\[(\{filename:.+?\})\]/.exec(readFileSync(join(pglite, name), 'utf8'))?.[1]
  }
  if (list === undefined) throw new Error('preview: PGlite no longer lists its files')
  for (const [, name, start, end] of list.matchAll(/filename:"([^"]+)",start:(\d+),end:(\d+)/g)) {
    if (unused.test(name)) bytes.fill(0, Number(start), Number(end))
  }
  return bytes
}

/**
 * Start the worker once without a snapshot. It makes the database, loads the
 * demo organization and answers both, so a page starts without that work.
 */
async function demoDatabase() {
  const worker = new Worker(join(here, 'node-worker.mjs'), {
    workerData: { script: join(out, 'server.js') },
    // It writes a line for each email; an error comes as a message.
    stdout: true,
    stderr: true,
  })
  const buffer = (bytes) =>
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const send = (message) => worker.postMessage({ message })
  const initdb = buffer(readFileSync(join(pglite, 'initdb.wasm')))
  send({ type: 'boot', build: '', control: '', examples: '', at: Date.now(), initdb })
  send({ type: 'part', name: 'postgres', bytes: buffer(wasm) })
  send({
    type: 'part',
    name: 'data',
    bytes: buffer(small(readFileSync(join(pglite, 'pglite.data')))),
  })
  const heard = (type) =>
    new Promise((resolve, reject) => {
      worker.on('error', reject)
      worker.on('message', (message) => {
        if (message.type === 'failed') reject(new Error(message.error))
        if (message.type === type) resolve(message)
      })
    })
  // The worker answers the database first and then serves it.
  const [dumped, ready] = await Promise.all([heard('dumped'), heard('ready')])
  const first = await record(worker, ready, heard)
  void worker.terminate()
  return { ...dumped, snapshot: new Uint8Array(dumped.snapshot), first }
}

/**
 * The scripts of the first screen, named in app.html, so a device asks for all of
 * them at once and not for each when the one before it arrived.
 */
function preloadFirstScreen() {
  const assets = readdirSync(join(out, 'assets'))
  const needed = new Set()
  const need = (name) => {
    if (needed.has(name) || !assets.includes(name)) return
    needed.add(name)
    const code = readFileSync(join(out, 'assets', name), 'utf8')
    for (const [, from] of code.matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) need(from)
  }
  for (const start of ['main', 'InboxPage', 'RequestView']) {
    const name = assets.find((each) => each.startsWith(`${start}-`) && each.endsWith('.js'))
    if (name === undefined) throw new Error(`preview: the build has no ${start}`)
    need(name)
  }
  const html = readFileSync(join(out, 'app.html'), 'utf8')
  const links = [...needed]
    .filter((name) => !html.includes(name))
    .map((name) => `    <link rel="modulepreload" crossorigin href="./assets/${name}" />\n`)
  writeFileSync(join(out, 'app.html'), html.replace('  </head>', `${links.join('')}  </head>`))
}
preloadFirstScreen()

if (values.base !== undefined) {
  for (const name of ['index.html', 'app.html']) {
    const html = readFileSync(join(out, name), 'utf8')
    writeFileSync(
      join(out, name),
      html.replace('<head>', `<head>\n    <base href="${values.base}" />`)
    )
  }
}

let total = 0
for (const name of readdirSync(out, { recursive: true })) {
  const { size } = statSync(join(out, name))
  total += size
  console.log(`${String(size).padStart(9)}  ${name}`)
}
console.log(`${String(total).padStart(9)}  ${out}`)
const start = Object.values(site).reduce((sum, file) => sum + file.bytes, 0)
console.log(`${String(first.bytes).padStart(9)}  for the first page of a new workspace`)
console.log(`${String(start).padStart(9)}  for the server, behind it`)
