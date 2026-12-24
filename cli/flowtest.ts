import { relative, resolve } from 'node:path'
import { readCases } from '../engine/caseFile.js'
import { type CaseResult, type Mismatch, runCases } from '../engine/cases.js'
import { compileRules } from '../engine/compile.js'
import type { Args } from './args.js'
import { casesBeside, flowFilesIn, readCaseFile, readFlowFile, slugOfFile } from './flowfile.js'

// DX-6, DR-1: `flow test`. It reads a flow file and its cases, lets the engine
// run them (engine/cases.ts) and prints what did not hold. No server, no
// database and no network, so it runs in a pull request.

export const FLOW_TEST_USAGE = 'flow test [<flow file | folder>] [<case file>]'

type FileResult = {
  readonly flow: string
  readonly cases: string
  readonly results: readonly CaseResult[]
}

/** `flow test`: 0 when every case holds, 1 when one does not or the files cannot be read. */
export async function runFlowTest(args: Args, json: boolean, cwd: string): Promise<number> {
  const [, , target = '.', caseFile] = args.positionals
  const pairs = pairsOf(target, caseFile, cwd)
  const files: FileResult[] = []
  for (const { flow, cases } of pairs) {
    try {
      const definition = compileRules(await readFlowFile(flow, cwd))
      files.push({
        flow,
        cases,
        results: runCases(definition, readCases(await readCaseFile(cases, cwd))),
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `${flow}: ${reason.replace(/^cases: /, `${relative(cwd, resolve(cwd, cases))}: `)}`
      )
    }
  }
  const all = files.flatMap((file) => file.results)
  const failed = all.filter((result) => !result.ok).length
  const passed = all.length - failed
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: failed === 0, passed, failed, files })}\n`)
  } else {
    const color = process.stdout.isTTY === true && process.env.NO_COLOR === undefined
    process.stdout.write(`${textOf(files, passed, failed, color)}\n`)
  }
  return failed === 0 ? 0 : 1
}

/** Each flow with its cases: the two that are named, or every flow of a folder that has cases. */
function pairsOf(
  target: string,
  caseFile: string | undefined,
  cwd: string
): readonly { readonly flow: string; readonly cases: string }[] {
  const inFolder = flowFilesIn(target, cwd)
  if (inFolder === undefined) {
    const cases = caseFile ?? casesBeside(target, cwd)
    if (cases === undefined) {
      const slug = slugOfFile(target)
      throw new Error(
        `${target} has no cases: write ${slug}.cases.json or ${slug}.cases.ts beside it`
      )
    }
    return [{ flow: target, cases }]
  }
  if (caseFile !== undefined)
    throw new Error(`name one flow file with the cases: ${FLOW_TEST_USAGE}`)
  const pairs = inFolder.flatMap((flow) => {
    const cases = casesBeside(flow, cwd)
    return cases === undefined ? [] : [{ flow, cases }]
  })
  if (pairs.length === 0) throw new Error(`${target} holds no flow file with cases beside it`)
  return pairs
}

function textOf(
  files: readonly FileResult[],
  passed: number,
  failed: number,
  color: boolean
): string {
  const paint = (code: number, text: string) => (color ? `\u001b[${code}m${text}\u001b[0m` : text)
  const lines: string[] = []
  for (const file of files) {
    lines.push(file.flow)
    for (const result of file.results) {
      lines.push(`  ${result.ok ? paint(32, 'ok  ') : paint(31, 'FAIL')}  ${result.name}`)
      for (const mismatch of result.mismatches) lines.push(...mismatchLines(mismatch))
    }
    lines.push('')
  }
  const total = passed + failed
  lines.push(
    failed === 0
      ? `${total} ${total === 1 ? 'case holds' : 'cases hold'}`
      : `${failed} of ${total} ${total === 1 ? 'case' : 'cases'} failed`
  )
  return lines.join('\n')
}

/** One mismatch: what it is about, the two sides below each other, and the reasons. */
function mismatchLines({ what, expected, got, why }: Mismatch): readonly string[] {
  const side = (label: string, text: string): string[] =>
    text
      .split('\n')
      .map((line, index) => `          ${(index === 0 ? label : '').padEnd(10)}${line}`)
  return [
    `        ${what}`,
    ...side('expected', expected),
    ...side('got', got),
    ...why.flatMap((reason) => side('', reason)),
  ]
}
