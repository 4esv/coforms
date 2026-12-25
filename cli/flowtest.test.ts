import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { parse, serialize } from '../engine/definition.js'

// DX-3, DX-5, DX-6, DF-1, DF-4, DR-1, I9: `flow test`, `flow json`, `flow types` and a flow
// file in TypeScript, run as a person runs them. The examples of the
// repository are the fixtures, so they stay true.

const entry = join(import.meta.dirname, 'main.ts')
const examples = join(import.meta.dirname, '..', 'examples')
vi.setConfig({ testTimeout: 30_000 })

/** Run the bin in `cwd`, with no server configured. */
function coforms(cwd: string, ...args: readonly string[]) {
  const env = { ...process.env, COFORMS_CREDENTIALS: join(cwd, 'none.json'), COFORMS_SERVER: '' }
  const { status, stdout, stderr } = spawnSync(process.execPath, [entry, ...args], {
    cwd,
    env,
    encoding: 'utf8',
  })
  return { status, stdout, stderr }
}

/** A copy of the examples outside the repository, where nothing resolves `coforms` but the command. */
function copied(): string {
  const cwd = mkdtempSync(join(tmpdir(), 'coforms-flow-test-'))
  cpSync(examples, cwd, { recursive: true })
  return cwd
}

function change(cwd: string, file: string, from: string, to: string): void {
  const text = readFileSync(join(cwd, file), 'utf8')
  expect(text).toContain(from)
  writeFileSync(join(cwd, file), text.replace(from, to))
}

test('DX-6 the cases of every example hold, in a folder outside the repository', () => {
  const result = coforms(copied(), 'flow', 'test')
  expect(result.stderr).toBe('')
  expect(result.stdout).toContain('event-proposal.flow.json\n')
  expect(result.stdout).toContain('travel-request.flow.ts\n')
  expect(result.stdout).toMatch(/\n\d+ cases hold\n$/)
  expect(result.status).toBe(0)
})

test('DX-6 a case that does not hold exits 1 and says what differs and why', () => {
  const cwd = copied()
  change(cwd, 'travel-request.flow.ts', 'const LIMIT = 400', 'const LIMIT = 1000')
  const text = coforms(cwd, 'flow', 'test', 'travel-request.flow.ts')
  expect(text.status).toBe(1)
  expect(text.stdout).toContain(
    [
      '        route',
      '          expected  request, manager, finance',
      '          got       request, manager',
      '                    finance is skipped when total <= 1000; total is 900',
    ].join('\n')
  )
  expect(text.stdout).toMatch(/\n3 of 8 cases failed\n$/)

  const json = JSON.parse(coforms(cwd, 'flow', 'test', '--json').stdout)
  expect(json).toMatchObject({ ok: false, failed: 3 })
  expect(json.files.map((file: { flow: string }) => file.flow)).toEqual([
    'event-proposal.flow.json',
    'supplier-contract.flow.ts',
    'time-off.flow.ts',
    'travel-request.flow.ts',
  ])
})

test('DX-6 a file that cannot be tested exits 1 and names the file', () => {
  const cwd = copied()
  change(cwd, 'event-proposal.cases.json', '"done": true', '"doen": true')
  const typo = coforms(cwd, 'flow', 'test', 'event-proposal.flow.json')
  expect(typo.status).toBe(1)
  expect(typo.stderr).toContain('event-proposal.cases.json: cases[0].expect has no doen')
  writeFileSync(join(cwd, 'bare.flow.json'), '{}')
  expect(coforms(cwd, 'flow', 'test', 'bare.flow.json').stderr).toContain(
    'bare.flow.json has no cases: write bare.cases.json or bare.cases.ts beside it'
  )
})

test('#296 a rule that reads outside itself is named, with the way out', () => {
  const cwd = copied()
  change(cwd, 'travel-request.flow.ts', '!/, Norway$/.test(data.destination)', 'data.total > LIMIT')
  const { stdout } = coforms(cwd, 'flow', 'test', 'travel-request.flow.ts')
  expect(stdout).toContain('write LIMIT inside it, or use a condition tree')
})

test('DF-4 flow json gives the canonical file, and a push of the source gives the same draft (I9)', () => {
  const cwd = copied()
  const { stdout, status } = coforms(cwd, 'flow', 'json', 'travel-request.flow.ts')
  expect(status).toBe(0)
  expect(serialize(parse(stdout))).toBe(stdout)
  expect(coforms(cwd, 'flow', 'push', 'travel-request.flow.ts').status).toBe(0)
  const stored = JSON.parse(readFileSync(join(cwd, '.coforms', 'travel-request.json'), 'utf8'))
  expect(stored.draft).toEqual(JSON.parse(stdout))
})

test('DX-5 flow init --ts writes a flow in TypeScript that validates', () => {
  const cwd = copied()
  expect(coforms(cwd, 'flow', 'init', 'leave', '--ts').stdout).toBe('wrote leave.flow.ts\n')
  const valid = coforms(cwd, 'flow', 'validate', 'leave.flow.ts')
  expect(valid.stderr).toBe('')
  expect(valid.stdout).toBe('valid: leave.flow.ts\n')
})

test('DX-5 flow types writes the values, the steps and the outcomes of a flow', () => {
  const { stdout } = coforms(copied(), 'flow', 'types', 'travel-request.flow.ts')
  expect(stdout).toContain('export type TravelRequestValues = {')
  expect(stdout).toContain('  /** Estimated total */\n  total: number\n')
  expect(stdout).toContain('  quote?: string\n')
  expect(stdout).toContain("  budget_code?: '1100 Exhibits' | '2100 Schools' | '4000 Office'\n")
  expect(stdout).toContain("export type TravelRequestStep = 'request' | 'manager' | 'finance'")
  expect(stdout).toContain("  finance: 'approve' | 'send_back'\n")
})

test('DE-1 the flow and the outputs that the README and the guide show are the real ones', () => {
  const repo = join(examples, '..')
  const source = readFileSync(join(examples, 'time-off.flow.ts'), 'utf8').trim()
  const cases = readFileSync(join(examples, 'time-off.cases.json'), 'utf8').trim()
  const read = (path: string) => readFileSync(join(repo, path), 'utf8')
  const cwd = copied()
  change(cwd, 'time-off.flow.ts', "{ var: 'days' }, 2]", "{ var: 'days' }, 5]")
  const failed = coforms(cwd, 'flow', 'test', 'time-off.flow.ts').stdout.trim()
  expect(failed).toContain('1 of 2 cases failed')
  for (const page of ['README.md', 'docs/flow-files.md']) expect(read(page)).toContain(source)
  expect(read('docs/test-a-flow.md')).toContain(cases)
  for (const page of ['README.md', 'docs/test-a-flow.md']) expect(read(page)).toContain(failed)
})
