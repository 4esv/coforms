import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { TrackerStep } from '../interface/client/client.js'
import { partLines, partsText, skippedPartsOf } from './parts.js'

// Issue #317, S20, WF-6: what the commands say about the parts of a step.

vi.setConfig({ testTimeout: 30_000 })

const review: TrackerStep = {
  key: 'review',
  state: 'opened',
  required: 3,
  parts: [
    { key: 'advisor', state: 'approved' },
    { key: 'finance', state: 'waiting', required: 2, approvals: 1, pending: ['kim', 'jo'] },
    {
      key: 'registrar',
      state: 'waiting',
      required: 1,
      approvals: 0,
      pending: [],
      unroutable: true,
    },
    { key: 'safety', state: 'skipped', condition: { '<=': [{ var: 'amount' }, 500] } },
  ],
}

test('#317 S20 the line of a step counts its parts and says which ones it waits for', () => {
  expect(partsText(review)).toBe('1 of 3 parts approved, waits for finance and registrar')
  const [advisor, , registrar] = review.parts ?? []
  if (advisor === undefined || registrar === undefined) throw new Error('no parts')
  expect(partsText({ ...review, required: 1, parts: [advisor] })).toBe('1 of 1 parts approved')
  expect(partLines(review)).toEqual([
    '    advisor: approved',
    '    finance: waiting (1 of 2 approve; waits for kim, jo)',
    '    registrar: waiting (too few people can decide)',
    '    safety: skipped (when amount <= 500)',
  ])
  expect(partLines({ key: 'order', state: 'unopened' })).toEqual([])
})

test('#317 S20 a dry run names the condition of a part that does not apply', () => {
  const part = { completion: { count: 1 }, required: 0, deciders: [], unroutable: false }
  const condition = { var: 'small' }
  const parts = [
    { key: 'legal', ...part },
    { key: 'finance', ...part, condition },
  ]
  const step = { step: 'review', completion: 'all' as const, required: 1, deciders: ['kim'] }
  expect(skippedPartsOf([{ ...step, unroutable: false, parts }])).toEqual([
    { step: 'review/finance', condition },
  ])
})

function coforms(cwd: string, ...args: readonly string[]) {
  const env = { ...process.env, COFORMS_CREDENTIALS: join(cwd, 'none.json'), COFORMS_SERVER: '' }
  const entry = join(import.meta.dirname, 'main.ts')
  return spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8' })
}

test('#317 WF-6 a flow whose parts can all be left out is valid, and the command warns', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'coforms-317-'))
  const skipWhen = { '<=': [{ var: 'amount' }, 500] }
  const steps = [
    { key: 'request', targets: [{ starter: 'starter' }] },
    {
      key: 'review',
      outcomes: ['approve'],
      parts: [
        { key: 'legal', targets: [{ user: 'lee' }], skipWhen },
        {
          key: 'finance',
          targets: [{ user: 'kim' }],
          skipWhen: { '<=': [{ var: 'amount' }, 900] },
        },
      ],
    },
  ]
  writeFileSync(join(cwd, 'buy.flow.json'), JSON.stringify({ schemaVersion: 2, steps }))
  const checked = coforms(cwd, 'flow', 'validate', 'buy.flow.json')
  expect(checked.status, checked.stderr).toBe(0)
  expect(checked.stdout).toContain('warning: step review: every part has a condition')
  const pushed = coforms(cwd, 'flow', 'push', 'buy.flow.json', '--json')
  expect(JSON.parse(pushed.stdout).warnings).toHaveLength(1)
  writeFileSync(join(cwd, 'data.json'), JSON.stringify({ amount: 700 }))
  const run = ['flow', 'dry-run', 'buy', '--data', 'data.json', '--as', 'sam'] as const
  expect(coforms(cwd, ...run).stdout).toContain('skipped parts: review/finance\n')
  expect(JSON.parse(coforms(cwd, ...run, '--json').stdout).skippedParts).toMatchObject([
    { step: 'review', part: 'finance' },
  ])
})
