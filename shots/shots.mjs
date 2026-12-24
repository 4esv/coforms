import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const b = spawnSync('pnpm', ['build:web'], { encoding: 'utf8' }); note(`build ${b.status} ${(b.stdout + b.stderr).slice(-700)}`)
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_PUBLIC_URL: 'http://localhost:8090', TZ: 'America/New_York' }
const cli = (...a) => spawn('node', ['cli/main.ts', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const run = (...a) => new Promise((ok) => { const p = cli(...a); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', (c) => { note(`${a.join(' ')} -> ${c} ${s.slice(-300)}`); ok(s) }) })
const init = cli('init', '--config', '/tmp/c.toml', '--public-url', env.COFORMS_PUBLIC_URL, '--admin-email', 'admin@example.org', '--no-open')
init.stderr.on('data', (d) => note(`server: ${d}`.slice(0, 400)))
for (let i = 0; i < 60; i++) { try { if ((await fetch('http://localhost:8090/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
await run('seed', 'demo', '--profile', 'organization', '--config', '/tmp/c.toml')
const browser = await chromium.launch()
const B = 'http://localhost:8090'
const phone = { ...devices['iPhone 14'] }; delete phone.defaultBrowserType
const DESK = { viewport: { width: 1440, height: 900 } }, LAP = { viewport: { width: 1280, height: 800 } }
async function open(opt, principal) {
  const ctx = await browser.newContext({ locale: 'en-US', ...opt }); const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`PAGEERROR ${page.url()} ${e.message.slice(0, 400)}`))
  page.on('console', (m) => { if (m.type() === 'error') note(`console ${page.url()} ${m.text().slice(0, 300)}`) })
  await page.goto(B + '/classic/?forms=1'); await page.waitForTimeout(500)
  if (principal === undefined) await page.locator('button').first().click().catch((e) => note(e.message))
  else {
    const r = await page.request.post(B + '/api/v1/auth/demo', { data: { principal }, headers: { origin: B, 'sec-fetch-site': 'same-origin' } }); if (!r.ok()) note(`sign in ${principal} ${r.status()} ${await r.text()}`)
  }
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.goto(B + '/requests'); await page.waitForLoadState('networkidle').catch(() => {})
  return page
}
let n = 0
async function shot(page, name) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  try {
    await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, f), type: 'jpeg', quality: 82 })
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 600)}`) } }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(400) }


const scout = await open(DESK)
const session = await api(scout, '/api/v1/session'); const people = session.people ?? []
const who = (name) => people.find((p) => p.displayName.startsWith(name)).id
const M = who('Monica')
const say = (e) => note(e.message.slice(0, 260))
const LONG = async (p, name) => { // the whole height of the form
  const h = await p.evaluate(() => { const s = [...document.querySelectorAll('div')].filter((d) => d.scrollHeight > d.clientHeight + 40 && getComputedStyle(d).overflowY === 'auto').sort((a, b) => b.scrollHeight - a.scrollHeight)[0]; return s ? s.scrollHeight - s.clientHeight : 0 })
  const v = p.viewportSize(); await p.setViewportSize({ width: v.width, height: Math.min(9000, v.height + h) }); await shot(p, name); await p.setViewportSize(v)
}
const text = (p, key, value) => p.locator(`[data-field-row=${key}] input, [data-field-row=${key}] textarea`).first().fill(value)
const pick = async (p, label, option) => { await p.getByRole('combobox', { name: label }).or(p.getByRole('button', { name: label })).first().click(); await p.waitForTimeout(300); await p.getByRole('option', { name: option }).first().click() }
const date = async (p, key, value) => { const i = p.locator(`[data-field-row=${key}] input`).first(); await i.fill(value); await i.press('Enter'); await i.press('Tab') }
const number = async (p, key, value) => { const i = p.locator(`[data-field-row=${key}] input`).first(); await i.fill(String(value)); await i.press('Tab') }
async function lines(p, list) {
  for (const [i, line] of list.entries()) {
    if (i > 0) await p.locator('[data-add-row=lines]').click()
    for (const [c, value] of line.entries()) { const cell = p.locator(`[data-cell="${i}.${c}"] input`); await cell.fill(String(value)); await cell.press('Tab') }
  }
}
const LINES = [['Benchtop fatigue testing frame, 25 kN', 1, 18450], ['Hydraulic grips, wedge type, pair', 2, 1275.5], ['Load cell calibration kit with certificate', 1, 940], ['On-site installation and operator training', 3, 620]]
async function purchase(p) {
  await text(p, 'title', 'Fatigue testing frame for the structures laboratory')
  await pick(p, 'Department', 'Civil Engineering')
  await date(p, 'needed_by', '2027-02-15')
  await text(p, 'delivery_location', 'Structures laboratory, loading dock B')
  await text(p, 'vendor_name', 'Meridian Test Systems')
  await p.getByRole('radio', { name: 'Active vendor' }).click()
}

await step('last', async () => { const p = await open(DESK, M); await go(p, '/requests/new/purchase-requisition'); await shot(p, 'z-form'); await LONG(p, 'z-long'); const q = await open(phone, M); await go(q, '/requests/new/research-proposal'); await LONG(q, 'z-phone') })
await browser.close(); init.kill(); note('done'); process.exit(0)
