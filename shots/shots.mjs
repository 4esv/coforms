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

const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(300) }
const time = (slug, more = '') => `/?submissions=1&flow=${slug}&view=time${more}`
const tours = [['Dilys Morgan', ['travel-request', 'leave-request', 'room-booking']], ['Marcus Adeyemi', ['exhibit-proposal']], ['Rosalind Pike', ['purchase-over-250']], ['Kofi Mensah', ['equipment-loan']]]
for (const [label, opt] of [['phone', phone], ['desk', DESK], ['dark', { ...phone, colorScheme: 'dark' }]]) for (const [who, flows] of tours) {
  if (label === 'dark' && who !== 'Marcus Adeyemi' && who !== 'Dilys Morgan') continue
  await step(`${label} ${who}`, async () => {
    const p = await person(who, opt)
    for (const f of flows) {
      if (label === 'dark' && f === 'room-booking') continue
      await go(p, time(f)); await shot(p, `${label}-${f}`)
    }
    await p.context().close()
  })
}
await step('clicks', async () => {
  const p = await person('Dilys Morgan', { ...phone, acceptDownloads: true })
  await go(p, '/?submissions=1&flow=travel-request&view=board')
  await p.locator('[data-sub-view="time"]').click(); await p.waitForSelector('[data-perf-finding]')
  note(`tab: ${p.url()} | ${await p.locator('[data-perf-finding]').textContent()}`)
  await p.locator('[data-perf-period]').selectOption('4'); await p.waitForTimeout(800); note(`period: ${p.url()} weeks ${await p.locator('[data-perf-weeks]').getAttribute('data-perf-weeks')}`)
  await p.locator('[data-perf-version]').selectOption('2'); await p.waitForTimeout(800); note(`version: ${p.url()} | ${await p.locator('[data-perf-finding]').textContent()}`)
  await p.locator('[data-perf-numbers] summary').click(); await shot(p, 'phone-numbers')
  const got = p.waitForEvent('download'); await p.locator('[data-perf-export]').click(); const file = await got
  note(`download ${file.suggestedFilename()} ${readFileSync(await file.path(), 'utf8').slice(0, 160)}`)
  await go(p, '/?submissions=1&state=overdue'); const again = p.waitForEvent('download'); await p.locator('[data-sub-export]').click(); const list = await again
  note(`list ${list.suggestedFilename()} ${readFileSync(await list.path(), 'utf8').split('\n').length} lines`); await shot(p, 'phone-list')
  const s = await person('Yusuf Karaca', phone); await go(s, time('incident-report')); await shot(s, 'phone-stranger')
})
await browser.close(); init.kill(); note('done'); process.exit(0)
