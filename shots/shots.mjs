import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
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
const DESK = { viewport: { width: 1360, height: 860 } }
async function person(name, opt) {
  const ctx = await browser.newContext(opt); const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`PAGEERROR ${name} ${page.url()} ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') note(`console ${name} ${page.url()} ${m.text().slice(0, 200)}`) })
  await page.goto(B + '/'); await page.getByText(name).first().click(); await page.waitForLoadState('networkidle').catch(() => {})
  return page
}
let n = 0
async function shot(page, name, full = true) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  await page.waitForTimeout(700); await page.screenshot({ path: join(OUT, f), fullPage: full, type: 'jpeg', quality: 70 })
  const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 500)}`) } }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const open = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle').catch(() => {}) }
await step('seeded', async () => {
  for (const [label, opt] of [['phone', phone], ['desk', DESK], ['dark', { ...phone, colorScheme: 'dark' }]]) {
    const p = await person('Rosalind Pike', opt)
    const rows = (await api(p, '/api/v1/instances?limit=100&state=rejected')).items
    note(`${label} rejected ${rows.length}`)
    const r = rows.find((x) => x.flowSlug === 'purchase-over-250' && x.stepIndex === 2) ?? rows[0]
    await open(p, `/?flow=${r.flowSlug}&instance=${r.id}`); await shot(p, `${label}-rejected`)
    if (label === 'dark') continue
    await open(p, '/?submissions=1&flow=purchase-over-250&view=board'); await shot(p, `${label}-board`, false)
    await open(p, '/?submissions=1&flow=purchase-over-250&view=list&state=rejected'); await shot(p, `${label}-list`, false)
  }
})
await step('act', async () => {
  const p = await person('Rosalind Pike', phone)
  const rows = (await api(p, '/api/v1/instances?limit=100&flow=purchase-over-250&state=waiting')).items.filter((x) => x.currentStep === 'finance')
  await open(p, `/?flow=purchase-over-250&instance=${rows[0].id}`)
  const claim = p.locator('[data-claim]'); if (await claim.count()) { await claim.click(); await p.waitForTimeout(1200) }
  await shot(p, 'phone-open')
  await p.locator('[data-outcome="reject"]').click(); await p.waitForTimeout(500)
  note(`asked: ${await p.locator('.action-bar .status').first().textContent()}`); await shot(p, 'phone-asked', false)
  await p.locator('[data-outcome-comment]').fill('We bought the same thing in spring. It is in the store room.')
  await p.locator('[data-outcome="reject"]').click(); await p.waitForTimeout(1500)
  note(`status: ${await p.locator('[data-status-line]').textContent()}`); await shot(p, 'phone-after-reject')
  await p.locator('[data-toast-undo]').click(); await p.waitForTimeout(1500)
  note(`undone: ${await p.locator('[data-status-line]').textContent()}`)
  await p.locator('[data-outcome-comment]').fill('Do we want to spend the last of the fund on this?')
  await p.locator('[data-outcome="ask_director"]').click(); await p.waitForTimeout(1500)
  note(`asked director: ${await p.locator('[data-status-line]').textContent()}`); await shot(p, 'phone-director')
})
await browser.close(); init.kill(); process.exit(0)
