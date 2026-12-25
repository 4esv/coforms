// #266: the one script of the landing page: the engine's dry run with the
// travel form, as a file of its own. No TypeScript rule runs on the page, so
// the sandbox for them (ADR 0008) and its WebAssembly stay out of it.

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const EMPTY = '\0absent:'

/** What the engine imports for a server only, and the names that it takes from there. */
const ABSENT = [
  [
    /(^|\/)sandbox\.js$/,
    ['runRule', 'withSharedFuel', 'SandboxError', 'furthest', 'ruleForm', 'wrap'],
  ],
  [/^node:/, ['createHash', 'randomUUID', 'stripTypeScriptTypes', 'isDeepStrictEqual']],
]

/** What the page has in their place. The hash of a definition tells its versions apart, and the page has one. */
const HERE = {
  withSharedFuel: 'export const withSharedFuel = (run) => run()',
  createHash:
    "export const createHash = () => ({ update() { return this }, digest: () => 'one version' })",
}

const absent = {
  name: 'coforms-absent',
  enforce: 'pre',
  resolveId(id) {
    const index = ABSENT.findIndex(([pattern]) => pattern.test(id))
    return index < 0 ? undefined : `${EMPTY}${index}`
  },
  load(id) {
    if (!id.startsWith(EMPTY)) return undefined
    return ABSENT[Number(id.slice(EMPTY.length))][1]
      .map(
        (name) =>
          HERE[name] ??
          `export function ${name}() { throw new Error('${name} is not on this page') }`
      )
      .join('\n')
  },
}

/** The script as text. */
export async function landingScript() {
  const result = await build({
    configFile: false,
    logLevel: 'warn',
    root: here,
    plugins: [absent],
    build: {
      write: false,
      target: 'es2022',
      rollupOptions: {
        input: join(here, 'landing.js'),
        output: { format: 'es', entryFileNames: 'landing.js', codeSplitting: false },
        // Only the pieces of the page do something by themselves.
        treeshake: {
          moduleSideEffects: (id) => /website\/(?:landing|hero|desk|months)\.js$/.test(id),
        },
      },
    },
  })
  const { output } = Array.isArray(result) ? result[0] : result
  const chunks = output.filter((one) => one.type === 'chunk')
  if (chunks.length !== 1) throw new Error(`the landing page has one script, not ${chunks.length}`)
  return chunks[0].code
}
