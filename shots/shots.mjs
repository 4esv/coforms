import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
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
  await page.goto(B + '/')
  if (name) { await page.getByText(name).first().click(); await page.waitForLoadState('networkidle').catch(() => {}) }
  return page
}
let n = 0
async function shot(page, name, full = true) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  try {
    await page.waitForTimeout(700); await page.screenshot({ path: join(OUT, f), fullPage: full, type: 'jpeg', quality: 70 })
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 500)}`) } }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)

const find = (rows, re) => rows.find((r) => re.test(r.flowSlug) && r.state === 'waiting' && r.assignees.some((a) => a.displayName === 'Dilys Morgan') && r.starter.displayName === 'Leilani Kahale')
await step('inbox', async () => {
  const bea = await person('Beatriz Navarro', DESK); await bea.waitForTimeout(1500)
  note(`before title=${await bea.title()} badge=${await bea.locator('[data-nav-count]').allTextContents()} rows=${await bea.locator('.rows li').count()}`)
  await shot(bea, 'desk-home-before', false)
  const phoneBea = await person('Beatriz Navarro', { ...phone, colorScheme: 'dark' })
  const p = await person('Dilys Morgan', phone); await p.waitForTimeout(1200); await shot(p, 'phone-dilys-home', false)
  const row = find((await api(p, '/api/v1/instances?limit=100')).items, /travel/)
  const lei = await person('Leilani Kahale', phone); await lei.goto(`${B}/?flow=travel-request&instance=${row.id}`); await lei.waitForTimeout(800)
  await p.goto(`${B}/?flow=travel-request&instance=${row.id}`); await p.waitForTimeout(800)
  const claim = p.getByRole('button', { name: /claim|take/i }).first(); if (await claim.count()) await claim.click().catch(() => {})
  await p.waitForTimeout(800); await shot(p, 'phone-dilys-task')
  await p.getByRole('button', { name: /^approve/i }).first().click(); await p.waitForTimeout(1500)
  const again = p.locator('dialog[open] button', { hasText: /approve/i }); if (await again.count()) await again.first().click()
  await bea.waitForTimeout(2500)
  note(`after title=${await bea.title()} badge=${await bea.locator('[data-nav-count]').allTextContents()} rows=${await bea.locator('.rows li').count()}`)
  await shot(bea, 'desk-home-after', false); await shot(phoneBea, 'phone-dark-home-after', false); await shot(lei, 'phone-starter-after', false)
})
await step('rename', async () => {
  for (const [l, o] of [['phone', phone], ['desk', DESK]]) {
    const p = await person('Dilys Morgan', o); await p.goto(`${B}/?flow=room-booking&builder=1`); await p.waitForTimeout(1500)
    await shot(p, `${l}-builder`, false)
    await p.click('[data-rename]'); await p.waitForTimeout(300); await shot(p, `${l}-rename`, false)
    await p.fill('[data-rename-title]', ''); await p.click('[data-rename-save]'); await p.waitForTimeout(300); note(`empty: ${await p.locator('dialog .field-error').allTextContents()}`)
    await p.fill('[data-rename-title]', `Book a room ${l}`); await p.keyboard.press('Enter'); await p.waitForTimeout(1200)
    note(`${l} title now ${await p.textContent('[data-builder-title]')} dialog=${await p.locator('dialog[open]').count()}`)
    await shot(p, `${l}-renamed`, false)
  }
})
await step('performance', async () => { const p = await person('Marcus Adeyemi', DESK); await p.goto(`${B}/?submissions=1&flow=exhibit-proposal&view=performance`); await p.waitForTimeout(1200); await shot(p, 'desk-performance') })
await browser.close(); process.exit(0)
