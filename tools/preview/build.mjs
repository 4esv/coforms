// Build the browser edition: the real server on PGlite and the interface, as a
// folder of files that runs in a page with nothing hosted.
//
//   node tools/preview/build.mjs [--out <folder>] [--pglite <folder>] [--binary-type wasm|text]
//
// PGlite is a tool of this build and not a dependency of CoForms: install
// `@electric-sql/pglite` in a folder of its own and name it with `--pglite` or
// COFORMS_PGLITE. `--binary-type text` ships the binary files as base64 text,
// for a host that serves no binary file.

import {
  copyFileSync,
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
import { gzipSync } from 'node:zlib'
import { build } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: join(root, 'preview-site') },
    pglite: { type: 'string', default: process.env.COFORMS_PGLITE ?? join(here, 'node_modules') },
    'binary-type': { type: 'string', default: 'wasm' },
    'no-minify': { type: 'boolean', default: false },
  },
})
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
for (const name of ['fs', 'fs/promises', 'path', 'url', 'timers/promises', 'module']) {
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
  // The script of the interface's own page is the start of the interface here too.
  interface: script(readFileSync(join(root, 'interface/app/index.html'), 'utf8')),
}

/** The sandbox of the TypeScript rules (#296) with its WebAssembly, or nothing before it exists. */
function rules() {
  const sandbox = join(root, 'engine/sandbox.ts')
  if (!existsSync(sandbox)) return 'export const wasm = undefined, loadSandbox = undefined'
  const wasm = createRequire(sandbox).resolve('@jitl/quickjs-wasmfile-release-sync/wasm')
  const packed = gzipSync(readFileSync(wasm), { level: 9 }).toString('base64')
  return `export const wasm = "${packed}"\nexport { loadSandbox } from ${JSON.stringify(sandbox)}`
}

/** The one inline script of a page. */
function script(html) {
  const found = /<script type="module">([\s\S]*?)<\/script>/.exec(html)
  if (found === null) throw new Error('preview: interface/app/index.html has no inline script')
  return found[1]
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
    if (/^\.\/(static|sql)\.js$/.test(id) && importer?.startsWith(join(root, 'server'))) {
      return shim('node.ts')
    }
    if (id.startsWith('/app/') || id.startsWith('/client/')) {
      return join(root, 'interface', id.replace(/\.js$/, '.ts'))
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
})
await bundle('device.ts', 'device.js', {
  ...bound(join(here, 'frame.ts'), [
    'Date',
    'EventSource',
    'WebSocket',
    'fetch',
    'history',
    'indexedDB',
    'localStorage',
    'location',
    'navigator',
    'sessionStorage',
  ]),
})

const packed = values['binary-type'] === 'text'
/** Write one binary file in the form that the host can serve, and answer how the page reads it. */
function binary(name, bytes) {
  const file = packed ? `${name}.txt` : `${name}.wasm`
  const content = packed ? Buffer.from(bytes).toString('base64') : bytes
  writeFileSync(join(out, file), content)
  return { name: file, bytes: content.length, packed }
}
const wasm = gzipSync(readFileSync(join(pglite, 'pglite.wasm')), { level: 9 })
const data = gzipSync(readFileSync(join(pglite, 'pglite.data')), { level: 9 })
const demo = await demoDatabase()
virtual.site = `export const at = ${demo.at}\nexport default ${JSON.stringify({
  server: { name: 'server.js', bytes: statSync(join(out, 'server.js')).size, packed: false },
  postgres: binary('postgres', wasm),
  data: binary('postgres-files', data),
  snapshot: binary('database', demo.snapshot),
})}`
await bundle('index.ts', 'index.js')
await bundle('pdf.ts', 'pdf.js')

/**
 * Start the worker once without a snapshot. It makes the database, loads the
 * demo organization and answers both, so a page starts without that work.
 */
async function demoDatabase() {
  const worker = new Worker(join(here, 'node-worker.mjs'), {
    workerData: { script: join(out, 'server.js') },
  })
  const buffer = (bytes) =>
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const initdb = buffer(readFileSync(join(pglite, 'initdb.wasm')))
  worker.postMessage({
    message: { type: 'boot', wasm: buffer(wasm), data: buffer(data), initdb, ahead: 0 },
  })
  return new Promise((resolve, reject) => {
    worker.on('error', reject)
    worker.on('message', (message) => {
      if (message.type === 'failed') reject(new Error(message.error))
      if (message.type !== 'dumped') return
      void worker.terminate()
      const snapshot = gzipSync(new Uint8Array(message.snapshot), { level: 9 })
      resolve({ at: message.at, snapshot })
    })
  })
}

const appHtml = readFileSync(join(root, 'interface/app/index.html'), 'utf8')
  .replace(/<script type="module">[\s\S]*?<\/script>/, '<script src="device.js"></script>')
  .replaceAll('"/app/', '"')
  .replace('</head>', '  <link rel="stylesheet" href="frame.css" />\n  </head>')
writeFileSync(join(out, 'app.html'), appHtml)
for (const file of readdirSync(join(root, 'interface/app')).filter((each) =>
  /\.(css|svg)$/.test(each)
)) {
  copyFileSync(join(root, 'interface/app', file), join(out, file))
}
for (const file of ['index.html', 'page.css', 'frame.css'])
  copyFileSync(join(here, file), join(out, file))

let total = 0
for (const name of readdirSync(out)) {
  const { size } = statSync(join(out, name))
  total += size
  console.log(`${String(size).padStart(9)}  ${name}`)
}
console.log(`${String(total).padStart(9)}  ${out}`)
