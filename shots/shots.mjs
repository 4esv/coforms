import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const b = spawnSync('pnpm', ['build:web'], { encoding: 'utf8' }); note(`build ${b.status} ${(b.stdout + b.stderr).slice(-300)}`)
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_PUBLIC_URL: 'http://localhost:8090', TZ: 'America/New_York' }
const cli = (...a) => spawn('node', ['cli/main.ts', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const run = (...a) => new Promise((ok) => { const p = cli(...a); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', (c) => { note(`${a.join(' ')} -> ${c} ${s.slice(-160)}`); ok(s) }) })
const init = cli('init', '--config', '/tmp/c.toml', '--public-url', env.COFORMS_PUBLIC_URL, '--admin-email', 'admin@example.org', '--no-open')
init.stderr.on('data', (d) => note(`server: ${d}`.slice(0, 400)))
for (let i = 0; i < 60; i++) { try { if ((await fetch('http://localhost:8090/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
await run('seed', 'demo', '--profile', 'organization', '--config', '/tmp/c.toml')
const browser = await chromium.launch(); const B = 'http://localhost:8090'
const phone = { ...devices['iPhone 14'] }; delete phone.defaultBrowserType
const DESK = { viewport: { width: 1440, height: 900 } }, LAP = { viewport: { width: 1280, height: 800 } }
async function open(opt, principal) {
  const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York', acceptDownloads: true, ...opt }); const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`PAGEERROR ${page.url()} ${e.message.slice(0, 400)}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/401/.test(m.text())) note(`console ${page.url()} ${m.text().slice(0, 300)}`) })
  const r = await page.request.post(B + '/api/v1/auth/demo', { data: { principal }, headers: { origin: B, 'sec-fetch-site': 'same-origin' } }); if (!r.ok()) note(`sign in ${principal} ${r.status()} ${await r.text()}`)
  return page
}
let n = 0
async function shot(page, name) {
  const f = `s${String(++n)}-${name}.jpg`
  try { await page.waitForTimeout(450); await page.screenshot({ path: join(OUT, f), type: 'jpeg', quality: 82 })
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
    const cut = await page.evaluate(() => { const c = {}; for (const r of [...document.querySelectorAll('tr[data-row]')].slice(0, 18)) for (const td of r.querySelectorAll('td')) { const e = [td, ...td.querySelectorAll('.truncate')].some((x) => x.scrollWidth > x.clientWidth + 1); if (e) { const i = td.cellIndex; const h = document.querySelectorAll('thead th')[i]?.textContent ?? i; c[h] = (c[h] ?? 0) + 1 } } return c }); if (Object.keys(cut).length) note(`cut ${f} ${JSON.stringify(cut)}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 700)}`) } }
const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(400) }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const tick = async (p, i) => p.locator('[data-row] input[type=checkbox]').nth(i).check({ force: true })
await what()
await browser.close(); init.kill(); note('done'); process.exit(0)
async function what() {
  const D = 'Diane Kaplan', E = 'Eric Halvorsen', J = 'James Caldwell', M = 'Monica Alvarez', P = 'Priya Natarajan', R = 'Robert Lindqvist'
  await step('states', async () => {
    const p = await open({ ...LAP, serviceWorkers: 'block' }, E); let mode = 'slow'; await p.route((u) => u.pathname.startsWith('/api/v1/') && /instances|requests|board/.test(u.pathname), async (r) => { note(`${mode} ${r.request().method()} ${r.request().url().slice(21, 140)}`); if (mode === 'slow') { await new Promise((k) => setTimeout(k, 2500)); return r.continue() } if (mode === 'fail') return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"the store does not answer"}' }); if (mode === 'long') { const a = await r.fetch(); const j = await a.json(); j.items?.forEach((x, i) => { if (i % 3 === 0) { x.subject = 'Replacement of the air handling units in the east wing, including the removal of the present units, the certification of the new ones and more'; x.starter.displayName = 'Alexandrina Whitfield-Montgomery Castellanos de la Vega Smith'; x.assignees = x.assignees.map((y) => ({ ...y, displayName: 'Bartholomew Featherstonehaugh-Cholmondeley of the Long Name' })); x.flowTitle = 'Application for an exception from the standard purchasing procedure of the university' } }); return r.fulfill({ response: a, json: j }) } return r.continue() })
    await p.goto(B + '/requests'); await p.waitForTimeout(1500); await shot(p, 'state-loading'); await p.waitForTimeout(2500)
    mode = 'fail'; await p.goto(B + '/requests?status=done'); await p.waitForTimeout(1500); await shot(p, 'state-failed'); mode = 'long'; await go(p, '/requests'); await shot(p, 'state-long'); await p.setViewportSize({ width: 1600, height: 900 }); await shot(p, 'state-long-wide')
  })
}
