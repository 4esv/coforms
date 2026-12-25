import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { parse, serialize } from '../engine/definition.js'
import { contentHash } from '../engine/instance.js'

// Issue #38, S01, DF-1, DF-2, DF-4, DF-6, DX-3, DR-1, I6, I7, I9: the `coforms`
// flow commands. The checks run the bin as a user would, so they cover the
// dispatch, the exit codes and the `--json` output together. `init` writes a
// canonical file (DF-1), `validate` rejects an invalid file and changes
// nothing (DF-1), `pull` reproduces the canonical file byte for byte (DF-4,
// I9), `push` stores the draft equal to the file (DF-4), `publish` freezes an
// immutable version with a content hash (DF-2), `diff` names the change (DF-6)
// and `dry-run` reports the route and the side-effect intents without writing
// an event (DR-1, I7). The output is deterministic (I6).

const entry = join(import.meta.dirname, 'main.ts')

// Each check spawns the bin as a user would, several times; on a loaded
// machine that exceeds the default five-second budget without any defect.
vi.setConfig({ testTimeout: 30_000 })

/** A fresh working directory for one command run. */
function workdir(): string {
  return mkdtempSync(join(tmpdir(), 'coforms-38-'))
}

/** Run the bin in `cwd` and capture its exit code and streams. */
function coforms(
  args: readonly string[],
  cwd: string
): { status: number | null; stdout: string; stderr: string } {
  // A sign-in on this machine would send the commands to its server.
  const env = { ...process.env, COFORMS_CREDENTIALS: join(cwd, 'none.json'), COFORMS_SERVER: '' }
  const result = spawnSync(process.execPath, [entry, ...args], { cwd, encoding: 'utf8', env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** The local `.coforms/<slug>.json` store, as the CLI writes it (DF-1, DF-4). */
type StoredFlow = {
  readonly slug: string
  readonly draft?: unknown
  readonly versions: readonly { version: number; contentHash: string; definition: unknown }[]
}

/** Read the store file that the CLI writes for one flow. */
function storedFlow(cwd: string, slug: string): StoredFlow {
  return JSON.parse(readFileSync(join(cwd, '.coforms', `${slug}.json`), 'utf8'))
}

/** A two-step flow; the advisor step is skipped when the data says so (WF-1). */
const TWO_STEP = `{
  "schemaVersion": 1,
  "steps": [
    { "key": "request", "targets": [{ "starter": "starter" }] },
    { "key": "advisor", "targets": [{ "field": "advisor" }], "skipWhen": { "var": "skip_advisor" } }
  ]
}
`

/** The same flow with the chair step added, a structural change (DF-6). */
const THREE_STEP = `{
  "schemaVersion": 1,
  "steps": [
    { "key": "request", "targets": [{ "starter": "starter" }] },
    { "key": "advisor", "targets": [{ "field": "advisor" }], "skipWhen": { "var": "skip_advisor" } },
    { "key": "chair", "targets": [{ "group": "CS-Chairs" }] }
  ]
}
`

test('#38 flow init writes a canonical flow file (S01, DF-1)', () => {
  const cwd = workdir()
  const result = coforms(['flow', 'init', 'course-overload'], cwd)
  expect(result.status, result.stderr).toBe(0)
  const text = readFileSync(join(cwd, 'course-overload.flow.json'), 'utf8')
  // Canonical means parse then serialize returns the same bytes (DF-4, I9).
  expect(text).toBe(serialize(parse(text)))
})

test('#38 flow validate names the error and changes nothing (S01, DF-1)', () => {
  const cwd = workdir()
  const path = join(cwd, 'bad.flow.json')
  const bad = '{ "schemaVersion": 3, "steps": [] }'
  writeFileSync(path, bad)
  const result = coforms(['flow', 'validate', 'bad.flow.json', '--json'], cwd)
  expect(result.status).not.toBe(0)
  const out = JSON.parse(result.stdout)
  expect(out.ok).toBe(false)
  expect(out.error).toMatch(/schemaVersion/)
  expect(readFileSync(path, 'utf8')).toBe(bad)
})

test('#38 flow pull reproduces the canonical file byte for byte (S01, DF-4, I9)', () => {
  const cwd = workdir()
  const path = join(cwd, 'course-overload.flow.json')
  expect(coforms(['flow', 'init', 'course-overload'], cwd).status).toBe(0)

  // A canonical file is unchanged: init then pull is byte for byte the same.
  const canonical = readFileSync(path, 'utf8')
  expect(coforms(['flow', 'pull', 'course-overload'], cwd).status).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe(canonical)

  // Any valid file is normalized to the canonical form of its own definition,
  // and a second pull is stable.
  const compact =
    '{"steps":[{"targets":[{"starter":"starter"}],"key":"start"}],"schemaVersion":2}\n'
  writeFileSync(path, compact)
  expect(coforms(['flow', 'pull', 'course-overload'], cwd).status).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe(serialize(parse(compact)))
  const pulled = readFileSync(path, 'utf8')
  expect(coforms(['flow', 'pull', 'course-overload'], cwd).status).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe(pulled)
})

test('#38 --json prints machine-readable JSON (S01, DX-3)', () => {
  const result = coforms(['flow', 'init', 'course-overload', '--json'], workdir())
  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout.trim()).toBe(
    JSON.stringify({ ok: true, slug: 'course-overload', path: 'course-overload.flow.json' })
  )
})

test('#38 flow push stores the draft equal to the file (S01, DF-4, I9)', () => {
  const cwd = workdir()
  const file = 'course-overload.flow.json'
  writeFileSync(join(cwd, file), TWO_STEP)
  const result = coforms(['flow', 'push', file, '--json'], cwd)
  expect(result.status, result.stderr).toBe(0)

  const flow = storedFlow(cwd, 'course-overload')
  // The draft equals the pushed file, read by the engine (DF-4).
  expect(flow.draft).toEqual(parse(TWO_STEP))
  // The first push opens a draft and publishes nothing (DF-1, DF-2).
  expect(flow.versions).toEqual([])
  // The stored draft is canonical: parse then serialize round trips (I9).
  expect(flow.draft).toEqual(JSON.parse(serialize(parse(TWO_STEP))))
  expect(JSON.parse(result.stdout)).toEqual({ ok: true, slug: 'course-overload', path: file })
})

test('#38 flow publish freezes an immutable version with a content hash (S01, DF-2)', () => {
  const cwd = workdir()
  const file = 'course-overload.flow.json'
  writeFileSync(join(cwd, file), TWO_STEP)
  expect(coforms(['flow', 'push', file], cwd).status).toBe(0)

  const result = coforms(['flow', 'publish', 'course-overload', '--json'], cwd)
  expect(result.status, result.stderr).toBe(0)
  const out = JSON.parse(result.stdout)
  expect(out.version).toBe(1)
  expect(out.contentHash).toBe(contentHash(parse(TWO_STEP)))

  const published = storedFlow(cwd, 'course-overload')
  expect(published.versions).toHaveLength(1)
  expect(published.versions[0].version).toBe(1)
  expect(published.versions[0].contentHash).toBe(contentHash(parse(TWO_STEP)))
  expect(published.versions[0].definition).toEqual(parse(TWO_STEP))

  // A later push opens a new draft; version 1 does not change (DF-2).
  writeFileSync(join(cwd, file), THREE_STEP)
  expect(coforms(['flow', 'push', file], cwd).status).toBe(0)
  const next = storedFlow(cwd, 'course-overload')
  expect(next.draft).toEqual(parse(THREE_STEP))
  expect(next.versions).toEqual(published.versions)
})

test('#38 flow diff names the change from a version to the draft (S01, DF-6)', () => {
  const cwd = workdir()
  const file = 'course-overload.flow.json'
  writeFileSync(join(cwd, file), TWO_STEP)
  expect(coforms(['flow', 'push', file], cwd).status).toBe(0)
  expect(coforms(['flow', 'publish', 'course-overload'], cwd).status).toBe(0)

  // The draft adds the chair step, so the change from version 1 names it.
  writeFileSync(join(cwd, file), THREE_STEP)
  expect(coforms(['flow', 'push', file], cwd).status).toBe(0)
  const toDraft = coforms(
    ['flow', 'diff', 'course-overload', '--from', '1', '--to', 'draft', '--json'],
    cwd
  )
  expect(toDraft.status, toDraft.stderr).toBe(0)
  expect(JSON.parse(toDraft.stdout).changes).toEqual([
    { class: 'structural', message: 'a step was added: chair', path: '/steps/chair' },
  ])

  // Publishing the draft makes version 2, and version 1 to version 2 differs.
  expect(coforms(['flow', 'publish', 'course-overload'], cwd).status).toBe(0)
  const between = coforms(['flow', 'diff', 'course-overload', '--from', '1', '--to', '2'], cwd)
  expect(between.status, between.stderr).toBe(0)
  expect(between.stdout).toContain('structural: a step was added: chair')

  // The draft equals version 2, so that difference is empty (DF-6).
  const same = coforms(
    ['flow', 'diff', 'course-overload', '--from', '2', '--to', 'draft', '--json'],
    cwd
  )
  expect(JSON.parse(same.stdout).changes).toEqual([])
})

test('#38 flow dry-run reports the route and intents and writes no event (S01, DR-1, I7)', () => {
  const cwd = workdir()
  const file = 'course-overload.flow.json'
  writeFileSync(join(cwd, file), TWO_STEP)
  expect(coforms(['flow', 'push', file], cwd).status).toBe(0)
  writeFileSync(join(cwd, 'sam.json'), '{"skip_advisor": true}')
  const store = join(cwd, '.coforms', 'course-overload.json')
  const before = readFileSync(store)

  const result = coforms(
    ['flow', 'dry-run', 'course-overload', '--data', 'sam.json', '--as', 'sam', '--json'],
    cwd
  )
  expect(result.status, result.stderr).toBe(0)
  const out = JSON.parse(result.stdout)
  expect(out.actor).toBe('sam')
  expect(out.route.active).toEqual(['request'])
  expect(out.route.skipped).toEqual([{ step: 'advisor', condition: { var: 'skip_advisor' } }])
  expect(out.intents).toEqual([])
  // The dry run writes no event and changes nothing (A6, I7).
  expect(readFileSync(store)).toEqual(before)

  // The run is deterministic (I6): the same data gives the same output.
  const again = coforms(
    ['flow', 'dry-run', 'course-overload', '--data', 'sam.json', '--as', 'sam', '--json'],
    cwd
  )
  expect(again.stdout).toBe(result.stdout)
})

test('ADR 0018: flow validate warns about a reject that walks on, and dry-run names every way (WF-2, DR-1)', () => {
  const cwd = workdir()
  const step = { key: 'chair', targets: [{ user: 'lin' }], outcomes: ['approve', 'reject'] }
  const write = (steps: readonly unknown[]) =>
    writeFileSync(join(cwd, 'trip.flow.json'), JSON.stringify({ schemaVersion: 2, steps }))
  const request = { key: 'request', targets: [{ starter: 'starter' }] }
  write([request, step])
  const warned = coforms(['flow', 'validate', 'trip.flow.json', '--json'], cwd)
  expect(warned.status).toBe(0)
  expect(JSON.parse(warned.stdout).warnings).toEqual([
    expect.stringContaining('step chair: a rejected submission ends as completed'),
  ])
  write([request, { ...step, transitions: { reject: { end: 'rejected' } } }])
  expect(coforms(['flow', 'validate', 'trip.flow.json'], cwd).stdout).not.toContain('warning')
  expect(coforms(['flow', 'push', 'trip.flow.json'], cwd).status).toBe(0)
  writeFileSync(join(cwd, 'data.json'), '{}')
  const dry = coforms(['flow', 'dry-run', 'trip', '--data', 'data.json', '--as', 'sam'], cwd)
  expect(dry.stdout).toContain('outcome: chair reject ends as rejected')
})

test('#316 flow validate names every mistake with its place, and what a valid file would do (DF-1, AG-6)', () => {
  const cwd = workdir()
  const write = (steps: readonly unknown[]) =>
    writeFileSync(join(cwd, 'trip.flow.json'), JSON.stringify({ schemaVersion: 2, steps }))
  const request = { key: 'request', targets: [{ starter: 'starter' }] }
  write([{ ...request, fields: [{ key: 'why', control: 'txt' }], takeover: 'sometimes' }])
  const refused = coforms(['flow', 'validate', 'trip.flow.json', '--json'], cwd)
  expect(refused.status).toBe(1)
  expect(JSON.parse(refused.stdout).problems.map(({ path }: { path: string }) => path)).toEqual([
    '/steps/request/fields/why/control',
    '/steps/request/takeover',
  ])
  write([{ ...request, fields: [{ key: 'why', control: 'select' }] }])
  const noted = coforms(['flow', 'validate', 'trip.flow.json'], cwd)
  expect(noted.status).toBe(0)
  expect(noted.stdout).toContain('note: /steps/request/fields/why: the field why has nothing')
})

test('#316 mcp refuses to start without the key of an agent and a server, and prints nothing', () => {
  const cwd = workdir()
  const run = (env: Readonly<Record<string, string>>) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [entry, 'mcp'], {
      cwd,
      encoding: 'utf8',
      input: '',
      env: {
        ...process.env,
        COFORMS_CREDENTIALS: join(cwd, 'none.json'),
        COFORMS_SERVER: '',
        COFORMS_AGENT_KEY: '',
        ...env,
      },
    })
    // The output belongs to the protocol, so a reason never goes there.
    expect(stdout).toBe('')
    return { status, stderr }
  }
  expect(run({})).toMatchObject({ status: 1, stderr: expect.stringContaining('COFORMS_AGENT_KEY') })
  const session = run({ COFORMS_AGENT_KEY: 'a-session-of-a-person' })
  expect(session).toMatchObject({ status: 1, stderr: expect.stringContaining('cfa_') })
  const nowhere = run({ COFORMS_AGENT_KEY: 'cfa_a1_x' })
  expect(nowhere).toMatchObject({ status: 1, stderr: expect.stringContaining('--server') })
  const ready = run({ COFORMS_AGENT_KEY: 'cfa_a1_x', COFORMS_SERVER: 'http://127.0.0.1:9' })
  expect(ready).toEqual({ status: 0, stderr: '' })
})
