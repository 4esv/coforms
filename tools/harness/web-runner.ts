import { isDeepStrictEqual } from 'node:util'
import { chromium } from 'playwright'
import type { State } from '../../engine/apply.js'
import { outboxOf } from '../../engine/outbox.js'
import { faultsOf } from '../ui/parts.js'
import { type RequestScreen, requestScreen } from '../ui/request.js'
import { postedOperation, sameOperation } from './predict.js'
import { guiSources, type RunOutcome, replayPrefix, runSteps, waitForEvent } from './runner.js'
import { clockOf, goldenViewPrefix, type Scenario, stepOperation, toView } from './scenario.js'
import { startApi } from './server.js'
import { ACTOR_COOKIE, startWeb } from './web.js'

// ADR 0025, #27, STORIES.md Golden path and Interface path: gui mode on the
// present interface. A story declares what a person does through the page
// objects of tools/ui; each part covers the next engine steps, and every event
// that the page appends must equal the engine's, by id, time, actor and
// payload (I6). The interface takes its clock and its ids from
// interface/web/lib/sources.ts, so nothing in the page knows of the harness.

/** What one person does on one request, and which engine steps that is. */
export type WebPart = {
  /** The request that the page opens. */
  readonly instance: string
  /** Who opens it; absent means the actor of the first engine step it covers. */
  readonly actor?: string
  /** How many engine steps it covers; absent means one, and zero only reads. */
  readonly steps?: number
  /**
   * What the person does. A string in its place says why no screen does it yet:
   * the step then goes through the API, and the path stays complete.
   */
  readonly act: ((screen: RequestScreen) => Promise<void>) | string
}

/** Run a path in Chromium and answer the end state and the side effects of its steps. */
export async function webRun(
  scenario: Scenario,
  path: readonly WebPart[],
  seed: State
): Promise<RunOutcome> {
  const clock = clockOf(scenario)
  const { bootstrap, membership, managers } = scenario
  const seams = { bootstrap, membership, managers }
  const api = startApi(seed, seams)
  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve))
  const web = await startWeb(api, seams)
  const browser = await chromium.launch()
  const seeded = seed.log.length
  let first = 0
  try {
    for (const [index, part] of path.entries()) {
      const covered = part.steps ?? 1
      const step = scenario.steps[Math.min(first, scenario.steps.length - 1)]
      if (step === undefined) throw new Error('web mode: the scenario has no step')
      const what = `web mode: part ${index + 1}, engine step ${first + 1}`
      if (typeof part.act === 'string') {
        for (let k = 0; k < covered; k += 1) {
          const answer = await fetch(`http://127.0.0.1:${api.port()}/api/v1/operations`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              postedOperation(scenario.steps[first + k] ?? step, first + k, clock)
            ),
          })
          if (answer.status !== 201) throw new Error(`${what}: ${await answer.text()}`)
        }
      } else {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        await context.addCookies([
          { name: ACTOR_COOKIE, value: part.actor ?? step.actor, url: web.origin },
        ])
        const page = await context.newPage()
        page.setDefaultTimeout(10_000)
        const faults = faultsOf(page)
        try {
          await page.addInitScript(guiSources(step, first, clock))
          const screen = requestScreen(page, web.origin)
          await screen.open(part.instance)
          await part.act(screen)
          await waitForEvent(api, seeded + first + covered)
        } catch (error) {
          const said = await page
            .locator('body')
            .ariaSnapshot({ timeout: 2_000 })
            .catch(() => 'no page')
          const events = api.state().log.slice(seeded)
          throw new Error(
            [
              `${what}: ${error instanceof Error ? error.message : String(error)}`,
              `events: ${events.map((event) => event.type).join(', ')}`,
              ...faults,
              said,
            ].join('\n')
          )
        } finally {
          await context.close()
        }
        // The harness has no realtime channel, so the page goes down its ladder (RT-1).
        const broken = faults.filter((fault) => !fault.includes('/api/v1/realtime'))
        if (broken.length > 0) throw new Error(`${what}: the page broke\n${broken.join('\n')}`)
      }
      const { log } = api.state()
      if (log.length !== seeded + first + covered) {
        throw new Error(`${what}: ${log.length - seeded - first} events, not ${covered}`)
      }
      for (let k = first; k < first + covered; k += 1) {
        const event = log[seeded + k]
        const declared = scenario.steps[k]
        if (event === undefined || declared === undefined) throw new Error(`${what}: no event`)
        const { operationId: id, type, at, actor, payload } = event
        const expected = stepOperation(declared, k, clock)
        if (!sameOperation({ id, type, at, actor, payload }, expected)) {
          throw new Error(
            `${what} differs from the engine's\n${JSON.stringify(event)}\n${JSON.stringify(expected)}`
          )
        }
      }
      first += covered
    }
    const state = replayPrefix(api.state(), seeded)
    return { state, intents: outboxOf(state.log) }
  } finally {
    await browser.close()
    await web.stop()
    await new Promise<void>((resolve) => api.server.close(() => resolve()))
  }
}

/** Prove that a path in the browser reaches what the same intents reach through the API (I4, I6). */
export async function proveWebPath(
  scenario: Scenario,
  path: readonly WebPart[],
  seed: State
): Promise<void> {
  const covered = path.reduce((total, part) => total + (part.steps ?? 1), 0)
  if (covered !== scenario.steps.length) {
    throw new Error(`web mode: the path covers ${covered} of ${scenario.steps.length} steps`)
  }
  const api = await runSteps(scenario, { mode: 'api', seed })
  const web = await webRun(scenario, path, seed)
  if (!isDeepStrictEqual(toView(web.state), toView(api.state))) {
    throw new Error('web mode and api mode differ in their end state')
  }
  if (!isDeepStrictEqual(toView(web.state), goldenViewPrefix(scenario, covered))) {
    throw new Error('web mode did not reach the golden end state')
  }
  if (!isDeepStrictEqual(web.intents, api.intents)) {
    throw new Error('web mode and api mode differ in their side effects')
  }
}
