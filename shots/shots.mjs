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

// Who is who: an administrator, and the people who have work.
const scout = await open(DESK)
const session = await api(scout, '/api/v1/session'); const people = session.people ?? []
note(`${people.length} people`)
const who = (part) => people.find((p) => p.displayName.includes(part))?.id
await step('last', async () => {
  const p = await open(DESK, who('Robert')); const tall = async (u, h, n, w = 1440) => { await go(p, u); await p.waitForTimeout(700); await p.setViewportSize({ width: w, height: h }); await shot(p, n); await p.setViewportSize({ width: 1440, height: 900 }) }
  await tall('/reports', 1900, 'over'); await tall('/reports/travel-authorization?period=quarter', 2300, 'form'); await tall('/reports/policy-exception', 900, 'nothing'); await tall('/preferences/device', 900, 'device')
  await go(p, '/reports/purchase-requisition'); const head = p.locator('section[aria-label=Steps] th').nth(4); await head.locator('button').click({ force: true }); await p.waitForTimeout(400); note(`sorted by late: ${(await p.locator('section[aria-label=Steps] tbody tr').allInnerTexts()).map((t) => t.replaceAll('\n', ' ').replaceAll('\t', ' ')).join(' / ')}`); await head.scrollIntoViewIfNeeded(); await shot(p, 'sorted')
  await go(p, '/reports'); await p.locator('[data-filter=form]').first().click(); await p.getByRole('option', { name: 'Contract review' }).click(); await p.waitForTimeout(900); note(`form filter ${p.url()}`)
  await p.locator('[data-filter=period]').first().click(); await p.getByRole('option', { name: 'Custom' }).click(); await p.waitForTimeout(900); await shot(p, 'custom'); note(p.url())
  await p.context().setOffline(true); await p.evaluate(() => { history.pushState(null, '', '/reports/position-request'); dispatchEvent(new PopStateEvent('popstate')) }); await p.waitForTimeout(1500); await shot(p, 'offline'); await p.context().setOffline(false)
})
await step('phone', async () => { const p = await open(phone, who('Robert')); await go(p, '/reports/travel-authorization?period=365&show=finished'); await shot(p, 'phone-behind'); await go(p, '/reports'); await p.setViewportSize({ width: 390, height: 3400 }); await shot(p, 'phone-over') })
await browser.close(); init.kill(); note('done'); process.exit(0)
