// DF-1, DF-6, DX-6, AG-6, I8: `POST /api/v1/flows/{slug}/check`. It says
// everything that is wrong with a definition before anybody saves it. The
// engine decides (engine/check.ts); the route reads the published version and
// the teams, and writes nothing.

import type { Hono } from 'hono'
import { authorize } from '../engine/authorize.js'
import { readCases } from '../engine/caseFile.js'
import { type CheckedCase, changeEffect, checkCases, checkDefinition } from '../engine/check.js'
import { classifyChange } from '../engine/edit.js'
import { publishedFlow } from '../engine/flow.js'
import { contentHash } from '../engine/instance.js'
import { teamsOf } from '../engine/teams.js'
import { grantsOfPrincipal, readLog } from './db.js'
import type { Door } from './door.js'

/** Each case runs the whole flow, and a rule in TypeScript runs in the sandbox. */
const MAX_CASES = 100

/** How long the cases of one check may run. A rule that never ends takes half a second in each. */
const MAX_CASES_MS = 5_000

const EMPTY = { schemaVersion: 2, steps: [] }

export function mountCheck(app: Hono, door: Door): void {
  app.post('/api/v1/flows/:slug/check', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const slug = c.req.param('slug')
    const { pool } = door
    const grants = await grantsOfPrincipal(pool, entered.caller.principal.id)
    const resource = `flow:${slug}`
    if (!['flow.edit', 'flow.build'].some((scope) => authorize(grants, scope, resource))) {
      return c.json(
        { error: `checking a definition requires flow.edit or flow.build on ${resource}` },
        403
      )
    }
    const { definition: document, cases } = (await door.body(c)) ?? {}
    if (typeof document !== 'object' || document === null || Array.isArray(document)) {
      return c.json({ error: 'the body needs a definition' }, 400)
    }
    const listed = (cases as { readonly cases?: unknown } | undefined)?.cases
    if (Array.isArray(listed) && listed.length > MAX_CASES) {
      return c.json({ error: `one check runs at most ${MAX_CASES} cases` }, 400)
    }
    const log = await readLog(pool)
    const checked = checkDefinition(
      document,
      teamsOf(log).map((team) => team.name)
    )
    const { definition } = checked
    const problems = [...checked.problems]
    const published = publishedFlow(log, slug)
    let results: CheckedCase[] | undefined
    if (definition !== undefined && cases !== undefined) {
      try {
        const file = readCases(cases)
        results = []
        const end = Date.now() + MAX_CASES_MS
        for (const one of file.cases) {
          if (Date.now() >= end) {
            const left = file.cases.length - results.length
            const message = `the cases ran for ${MAX_CASES_MS / 1000} seconds, so ${left} of ${file.cases.length} did not run; a rule may take too long`
            problems.push({ path: '/cases', message })
            break
          }
          results.push(...checkCases(definition, { ...file, cases: [one] }, published?.definition))
          // The engine holds the thread for a case, so everybody else gets their turn after each.
          await new Promise((next) => setTimeout(next))
        }
      } catch (error) {
        results = undefined
        const message = error instanceof Error ? error.message : String(error)
        problems.push({ path: '/cases', message: message.replace(/^cases: /, '') })
      }
    }
    const changes =
      definition === undefined ? [] : classifyChange(published?.definition ?? EMPTY, definition)
    const { needs, sentences } = changeEffect(changes, published !== undefined)
    return c.json({
      slug,
      valid: definition !== undefined,
      problems,
      warnings: checked.warnings,
      ...(results === undefined ? {} : { cases: results }),
      ...(definition === undefined ? {} : { draftHash: contentHash(definition) }),
      ...(published === undefined ? {} : { publishedVersion: published.version }),
      changes,
      needs,
      effect: definition === undefined ? [] : sentences,
    })
  })
}
