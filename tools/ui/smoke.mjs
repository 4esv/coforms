#!/usr/bin/env node
// ADR 0025: the smoke run of the interface in Chromium. It opens every address
// of interface/web/routes.ts on a server with the demo university, in light, in
// dark and on a phone, and takes a picture of each. It fails on an exception, a
// break of the page policy, a missing file, an address that shows an error, a
// page that scrolls sideways, and a page without one first heading.
//
//   pnpm build:web && node tools/ui/smoke.mjs [--out <folder>] [--only <part of an address>] [--url <server>]
//
// Without --url it makes a database of its own next to the one that
// COFORMS_TEST_DATABASE_URL names, seeds it, serves it and drops it.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'

const REPO = resolve(import.meta.dirname, '..', '..')
const { values: flags } = parseArgs({
  options: {
    out: { type: 'string', default: process.env.COFORMS_SMOKE_OUT ?? 'smoke' },
    only: { type: 'string', default: '' },
    url: { type: 'string' },
  },
})
const out = resolve(flags.out)
mkdirSync(out, { recursive: true })

/** The person who may open every page. */
const ADMINISTRATOR = 'Eric Halvorsen'

const LOOKS = [
  { name: 'light', options: { viewport: { width: 1440, height: 900 }, colorScheme: 'light' } },
  { name: 'dark', options: { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } },
  {
    name: 'phone',
    options: {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: 'light',
    },
  },
]

const freePort = () =>
  new Promise((ok, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => ok(port))
    })
  })

/** Seed a university of its own and serve it. */
async function serve() {
  const base = process.env.COFORMS_TEST_DATABASE_URL
  if (base === undefined) throw new Error('set COFORMS_TEST_DATABASE_URL, or give --url')
  const database = new URL(base)
  const name = `coforms_smoke_${process.pid}`
  database.pathname = `/${name}`
  const folder = mkdtempSync(join(tmpdir(), 'coforms-smoke-'))
  const origin = `http://127.0.0.1:${await freePort()}`
  const settings = [
    ...['--config', join(folder, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', database.href, '--identity-provider', 'demo'],
    ...['--keycloak-url', 'http://127.0.0.1:1'],
  ]
  const cli = join(REPO, 'cli', 'main.ts')
  for (const args of [
    ['init', '--no-serve', '--admin-email', 'admin@demo.local'],
    ['seed', 'demo', '--profile', 'organization'],
  ]) {
    const { status, stderr } = spawnSync(process.execPath, [cli, ...args, ...settings], {
      cwd: REPO,
      encoding: 'utf8',
    })
    if (status !== 0) throw new Error(`${args.join(' ')}: ${stderr}`)
  }
  const server = spawn(process.execPath, [cli, 'serve', ...settings], {
    cwd: REPO,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let tries = 0; ; tries += 1) {
    const ready = await fetch(`${origin}/readyz`).then(
      (answer) => answer.ok,
      () => false
    )
    if (ready) break
    if (tries > 120 || server.exitCode !== null) throw new Error('the server did not start')
    await new Promise((ok) => setTimeout(ok, 250))
  }
  return {
    origin,
    stop: async () => {
      const gone = new Promise((ok) => server.once('exit', ok))
      server.kill('SIGTERM')
      await gone
      rmSync(folder, { recursive: true, force: true })
      spawnSync('psql', [base, '-qc', `drop database if exists "${name}" with (force)`])
    },
  }
}

/** Every address of the interface, with an example for each parameter. */
async function addresses(read, draft) {
  const source = readFileSync(join(REPO, 'interface/web/routes.ts'), 'utf8')
  const paths = [...source.matchAll(/path: '([^']+)'/g)]
    .map(([, path]) => path)
    .filter((path) => !path.startsWith('/dev/'))
  const requests = (await read('/instances?limit=200')).items
  const forms = await read('/flows')
  const teams = await read('/teams').catch(() => [])
  const connectors = await read('/connectors').catch(() => [])
  const roles = await read('/admin/roles')
  const open = requests.find((row) => row.state === 'waiting' && row.stepIndex > 1) ?? requests[0]
  const closed = requests.find((row) => row.state === 'done')
  const person = open.starter.id
  const examples = {
    '/requests/:id': [open.id, closed?.id].filter(Boolean).map((id) => ({ id })),
    '/drafts/:id': [{ id: draft }],
    '/drafts/:id/review': [{ id: draft }],
    '/access/roles/:role': roles.slice(0, 1).map((role) => ({ role: role.key })),
    '/preferences/:part': ['notifications', 'agents', 'appearance', 'device'].map((part) => ({
      part,
    })),
    '/people/:id': [{ id: person }],
    '/groups/:id': teams[0] === undefined ? [] : [{ id: teams[0].name }],
    '/connections/:name': connectors[0] === undefined ? [] : [{ name: connectors[0].name }],
    '/forms/:form/edit/:tab': ['fields', 'workflow', 'permissions', 'settings'].map((tab) => ({
      form: open.flowSlug,
      tab,
    })),
  }
  const list = paths.flatMap((path) => {
    if (!path.includes(':')) return [path]
    const all =
      examples[path] ??
      (/:(?!form\b)/.test(path) ? undefined : [{ form: forms[0]?.slug ?? open.flowSlug }])
    if (all === undefined) throw new Error(`the smoke run has no example for ${path}`)
    return all.map((example) =>
      path.replace(/:(\w+)/g, (_, name) => encodeURIComponent(example[name]))
    )
  })
  const extra = [
    '/requests?view=overdue',
    '/requests?q=zzzz',
    '/email?tab=templates',
    '/email?tab=templates&template=send-reassigned',
    `/requests/${open.id}?panel=activity`,
  ]
  return [...new Set([...list, ...extra, '/no-such-page'])].filter((path) =>
    path.includes(flags.only)
  )
}

const house = flags.url === undefined ? await serve() : { origin: flags.url, stop: async () => {} }
const { origin } = house
const browser = await chromium.launch()
const faults = []
let pictures = 0
try {
  for (const { name: look, options } of LOOKS) {
    const context = await browser.newContext({
      locale: 'en-US',
      reducedMotion: 'reduce',
      ...options,
    })
    const signed = await context.request.post(`${origin}/api/v1/auth/demo`, {
      data: { principal: ADMINISTRATOR },
      headers: { origin },
    })
    if (!signed.ok()) throw new Error(`sign in: ${signed.status()} ${await signed.text()}`)
    const read = async (path) => {
      const answer = await context.request.get(`${origin}/api/v1${path}`)
      if (!answer.ok()) throw new Error(`${path}: ${answer.status()}`)
      return answer.json()
    }
    // A draft of the administrator, so that its two pages have something to show.
    const { principal, csrfToken } = await read('/session')
    const draft = crypto.randomUUID()
    let begun = false
    for (const { slug } of await read('/flows')) {
      const answer = await context.request.post(`${origin}/api/v1/operations`, {
        data: {
          id: crypto.randomUUID(),
          type: 'instance.started@1',
          at: Date.now(),
          actor: principal.id,
          payload: { flow: slug, instanceId: draft, values: {} },
        },
        headers: { origin, 'x-csrf-token': csrfToken },
      })
      begun = answer.ok()
      if (begun) break
    }
    if (!begun) throw new Error('the administrator may start no form')
    for (const path of await addresses(read, draft)) {
      const page = await context.newPage()
      const say = (what) => faults.push(`${look} ${path}: ${what}`)
      page.on('pageerror', (error) => say(`exception: ${error.message}`))
      page.on('console', (message) => {
        const text = message.text()
        if (message.type() === 'error' && !text.startsWith('Failed to load resource')) {
          say(`console: ${text.slice(0, 300)}`)
        }
      })
      page.on('response', (answer) => {
        const { pathname } = new URL(answer.url())
        if (answer.status() >= 500 || (pathname.startsWith('/assets/') && answer.status() >= 400)) {
          say(`${answer.status()} ${pathname}`)
        }
      })
      await page.addInitScript(() => {
        globalThis.__refused = []
        document.addEventListener('securitypolicyviolation', (event) =>
          globalThis.__refused.push(`${event.violatedDirective} ${event.blockedURI}`)
        )
      })
      await page.goto(origin + path)
      await page
        .waitForFunction(
          () =>
            document.querySelector('h1') !== null &&
            document.querySelector('[aria-busy="true"]') === null,
          undefined,
          { timeout: 10_000 }
        )
        .catch(() => say('it never finished loading, or has no first heading'))
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => undefined)
      const seen = await page.evaluate(() => {
        const shown = (element) => element.checkVisibility()
        const wide = document.documentElement.scrollWidth - innerWidth
        // What stands out of the window and is not inside a region that scrolls.
        const out = [...document.querySelectorAll('button, a, input, h1, h2, p')]
          .filter((element) => {
            if (!shown(element) || element.closest('.sr-only, [aria-hidden="true"]')) return false
            const box = element.getBoundingClientRect()
            if (box.width === 0 || (box.right <= innerWidth + 1 && box.left >= -20)) return false
            for (let at = element.parentElement; at !== null; at = at.parentElement) {
              const { overflowX } = getComputedStyle(at)
              if (overflowX !== 'visible' && at.scrollWidth > at.clientWidth) return false
            }
            return true
          })
          .slice(0, 3)
          .map((element) => (element.textContent ?? '').trim().slice(0, 40))
        // A reader sees words: no id, no promise and no way to an older interface.
        // A text for a machine, such as a definition, has its ids (interface/web/ui/code.tsx).
        const code = [...document.querySelectorAll('[data-code]')].map((one) => one.innerText)
        const text = code.reduce((all, one) => all.replace(one, ''), document.body.innerText)
        const id = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/.exec(text)
        return {
          id: id?.[0],
          promise: /not here yet|coming soon/i.exec(text)?.[0],
          old: document.querySelectorAll('a[href*="/classic"]').length,
          stuck:
            document.querySelector('[role="main"] :is(button, a), main :is(button, a)') === null,
          first: [...document.querySelectorAll('h1')].filter(shown).length,
          titled: document.title.trim() !== '',
          refused: globalThis.__refused,
          wide,
          out,
        }
      })
      if (seen.first !== 1) say(`${seen.first} headings of level 1, not one`)
      if (!seen.titled) say('no title')
      if (seen.id !== undefined) say(`a raw id: ${seen.id}`)
      if (seen.promise !== undefined) say(`it says "${seen.promise}"`)
      if (seen.old > 0) say('a link to the interface before this one')
      if (seen.stuck) say('nothing to press: no way on')
      if (seen.wide > 1) say(`the page is ${seen.wide} px too wide`)
      for (const text of seen.out) say(`out of the window: "${text}"`)
      for (const refused of new Set(seen.refused)) say(`refused by the page policy: ${refused}`)
      const file = `${look}${path.replaceAll(/[^\w]+/g, '-').slice(0, 60)}.jpg`
      await page.screenshot({ path: join(out, file), type: 'jpeg', quality: 80 })
      pictures += 1
      await page.close()
    }
    await context.close()
  }
} finally {
  await browser.close()
  await house.stop()
}
const report = [`${pictures} pages, ${faults.length} faults`, ...faults].join('\n')
writeFileSync(join(out, 'report.txt'), `${report}\n`)
console.log(report)
process.exit(faults.length === 0 ? 0 : 1)
