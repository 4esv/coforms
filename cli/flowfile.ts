import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type FlowDefinition, parse } from '../engine/definition.js'

// DF-1, DF-4, DX-5: read a flow, or its test cases, from a file. JSON is
// read as text. TypeScript is imported: Node strips its types and the file
// gives the value as its default export (sdk/). Such a file is a program and
// runs with the rights of the person who starts the command.

/** The suffixes of a flow file: the canonical form (DF-1), and the source that gives one. */
export const FLOW_SUFFIX = '.flow.json'
export const FLOW_SOURCE_SUFFIX = '.flow.ts'
const CASES_SUFFIXES = ['.cases.ts', '.cases.json']

export function isFlowSource(file: string | undefined): file is string {
  return file?.endsWith(FLOW_SOURCE_SUFFIX) === true
}

/** The slug of a flow file: its name without the suffix (DF-4). */
export function slugOfFile(file: string): string {
  const base = basename(file)
  for (const suffix of [FLOW_SUFFIX, FLOW_SOURCE_SUFFIX]) {
    if (base.endsWith(suffix)) return base.slice(0, -suffix.length)
  }
  throw new Error(`flow file: ${base} must end with ${FLOW_SUFFIX} or ${FLOW_SOURCE_SUFFIX}`)
}

/** The definition of a flow file, held to the rules of the engine's parser. */
export async function readFlowFile(file: string, cwd: string): Promise<FlowDefinition> {
  slugOfFile(file)
  const path = resolve(cwd, file)
  if (!isFlowSource(file)) return parse(readFileSync(path, 'utf8'))
  // The JSON of the value is what a pull would write, so nothing else can pass.
  return parse(JSON.stringify(await defaultExport(path)))
}

/** The parsed content of a case file. */
export async function readCaseFile(file: string, cwd: string): Promise<unknown> {
  const path = resolve(cwd, file)
  if (file.endsWith('.ts')) return JSON.parse(JSON.stringify(await defaultExport(path)))
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${file} is not a JSON file: ${messageOf(error)}`)
  }
}

/** The case file beside a flow file, or undefined. */
export function casesBeside(file: string, cwd: string): string | undefined {
  const slug = slugOfFile(file)
  const beside = CASES_SUFFIXES.map((suffix) => join(dirname(file), `${slug}${suffix}`))
  return beside.find((path) => statSync(resolve(cwd, path), { throwIfNoEntry: false })?.isFile())
}

/** The flow files of a folder, by name. A folder that is named by a file is undefined. */
export function flowFilesIn(folder: string, cwd: string): readonly string[] | undefined {
  const path = resolve(cwd, folder)
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory() !== true) return undefined
  return readdirSync(path)
    .filter((name) => name.endsWith(FLOW_SUFFIX) || name.endsWith(FLOW_SOURCE_SUFFIX))
    .sort()
    .map((name) => join(folder, name))
}

async function defaultExport(path: string): Promise<unknown> {
  let module: { readonly default?: unknown }
  try {
    module = await import(pathToFileURL(path).href)
  } catch (error) {
    throw new Error(`${basename(path)}: ${messageOf(error)}`)
  }
  if (module.default === undefined) {
    throw new Error(`${basename(path)} has no default export; write export default defineFlow(...)`)
  }
  return module.default
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
