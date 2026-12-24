import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parse } from 'yaml'

// The checks of issue #96: CI runs the complete local check on every pull
// request. The changelog rule and the invariant rule run next to it.

const repo = join(import.meta.dirname, '..')

const read = (...path: readonly string[]): string =>
  readFileSync(join(repo, '.github', ...path), 'utf8')

test('#96 CI runs the complete local check on every pull request', () => {
  const workflow = read('workflows', 'ci.yml')
  expect(workflow, 'pull_request trigger').toContain('pull_request')
  expect(workflow, 'the setup action').toContain('uses: ./.github/actions/setup')
  expect(read('actions', 'setup', 'action.yml'), 'make setup').toContain('make setup')
  expect(workflow, 'make check').toContain('make check')
  expect(workflow, 'changelog rule').toContain('tools/changelog-rule.mjs')
  expect(workflow, 'invariant rule').toContain('tools/invariant-rule.mjs')
})

test('#96 the job "Local check" stands for every part of CI', () => {
  const { jobs } = parse(read('workflows', 'ci.yml'))
  const { result, ...parts } = jobs
  expect(result.name).toBe('Local check')
  expect(result.if, 'a skipped result would read as a pass').toBe('always()')
  expect([...result.needs].sort()).toEqual(Object.keys(parts).sort())
  // Every part of the integration suite runs, so no file is left out.
  const { part } = jobs.integration.strategy.matrix
  expect(part).toEqual(part.map((_: string, at: number) => `${at + 1}/${part.length}`))
})
