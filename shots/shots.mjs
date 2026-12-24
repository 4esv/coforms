import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_PUBLIC_URL: 'http://localhost:8090', TZ: 'America/New_York' }
const cli = (...a) => spawn('node', ['cli/main.ts', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const run = (...a) => new Promise((ok) => { const p = cli(...a); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', (c) => { note(`${a.join(' ')} -> ${c} ${s.slice(-200)}`); ok(s) }) })
const init = cli('init', '--config', '/tmp/c.toml', '--public-url', env.COFORMS_PUBLIC_URL, '--admin-email', 'admin@example.org', '--no-open')
init.stderr.on('data', (d) => note(`server: ${d}`.slice(0, 400)))
for (let i = 0; i < 60; i++) { try { if ((await fetch('http://localhost:8090/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
await run('seed', 'demo', '--profile', 'organization', '--config', '/tmp/c.toml')
const browser = await chromium.launch(); const B = 'http://localhost:8090'
const phone = { ...devices['iPhone 14'], timezoneId: 'America/New_York', deviceScaleFactor: 2 }; delete phone.defaultBrowserType
const DESK = { viewport: { width: 1360, height: 860 }, timezoneId: 'America/New_York' }
async function person(name, opt) {
  const ctx = await browser.newContext(opt); const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`PAGEERROR ${name} ${page.url()} ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') note(`console ${name} ${page.url()} ${m.text().slice(0, 200)}`) })
  await page.goto(B + '/'); await page.getByText(name).first().click(); await page.locator('.app-header').waitFor(); await page.waitForLoadState('networkidle').catch(() => {})
  return page
}
let n = 0
async function shot(page, name, full = false) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  try {
    await page.waitForTimeout(600); await page.screenshot({ path: join(OUT, f), fullPage: full, type: 'jpeg', quality: 72 })
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 600)}`) } }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const open = async (p, r) => { await p.goto(`${B}/?flow=${r.flowSlug}&instance=${r.id}`); await p.locator('[data-tracker]').waitFor(); await p.waitForLoadState('networkidle').catch(() => {}) }
const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle').catch(() => {}) }
const rowsOf = async (p) => (await api(p, '/api/v1/instances?limit=200')).items ?? []
const text = async (p, s) => (await p.locator(s).first().textContent().catch(() => null))

const mineOf = async (p) => { const me = (await api(p, '/api/v1/session')).principal.id; return [await rowsOf(p), (r) => r.assignees?.some((a) => a.id === me) && r.state === 'waiting'] }
await step('own', async () => {
  const h = await person('Yusuf Karaca', phone); const w = (await rowsOf(h)).find((x) => x.state === 'waiting' && x.starter?.displayName === 'Yusuf Karaca'); await open(h, w)
  await h.locator('[data-more]').click(); await h.locator('[data-open="withdraw"]').click(); await h.locator('[data-withdraw-reason]').fill('Wrong dates.'); await shot(h, 'phone-withdraw'); await h.locator('[data-withdraw]').click(); await h.locator('[data-close]').waitFor(); await shot(h, 'phone-withdrawn'); await h.locator('[data-undo]').click(); await h.locator('[data-close]').waitFor({ state: 'detached' }); note(`undone: ${await text(h, '[data-status-line]')}`); await h.context().close()
  const d = await person('Rosalind Pike', DESK); const [er, em] = await mineOf(d); const t = er.find((x) => em(x) && x.flowSlug === 'travel-request'); await open(d, t); await d.locator('[name="note_to_traveller"], [data-required] textarea').first().fill('Book by Friday.'); for (const s of await d.locator('[data-required] select').all()) await s.selectOption({ index: 1 }); await d.locator('[data-outcome="approve"]').click(); await d.locator('[data-toast]').waitFor({ timeout: 8000 }); await d.waitForTimeout(1500); await shot(d, 'desk-after'); await d.context().close()
})
await step('gui', async () => { const s = await new Promise((ok) => { const p = spawn('pnpm', ['exec', 'vitest', 'run', '--project', 'browser', '--reporter=default'], { env: process.env }); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', () => ok(s)) }); note(`GUI ${s.slice(-7000)}`) })
await browser.close(); init.kill(); note('done'); process.exit(0)
