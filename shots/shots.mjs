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
  const ctx = await browser.newContext(opt); ctx.setDefaultTimeout(6000); const page = await ctx.newPage()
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

const wait = (p, ms = 500) => p.waitForTimeout(ms)
const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(300) }
for (const [label, opt] of [['phone', phone], ['deskdark', { ...DESK, colorScheme: 'dark' }]]) await step(label, async () => {
  const p = await person('Dilys Morgan', opt)
  await go(p, '/?submissions=1&flow=exhibit-proposal&view=board'); await shot(p, `${label}-board`, false)
  await go(p, '/?flow=purchase-over-250&builder=1'); if (label === 'phone') { await p.locator('[data-field-index="0"] [data-field-label]').fill('Who sells it?'); await p.locator('h1').click(); await wait(p, 1200) } else { await p.locator('[data-field-index="1"] [data-field-label]').fill('Where does the order go?'); await p.locator('h1').click(); await wait(p, 1200) }
  await p.locator('[data-publish]').first().click(); await p.locator('.dialog').waitFor(); await p.locator('.dialog .btn-primary').click(); await wait(p, 2000); await shot(p, `${label}-published`, false)
  await p.locator('[data-sharing]').evaluate((e) => { e.open = true; scrollTo(0, e.getBoundingClientRect().top + scrollY - 130) }); await p.fill('[data-who-outcome]', 'Approve'); await p.selectOption('[data-who-step]', 'finance'); await p.click('[data-who-ask]'); note(`${label} who: ${await p.textContent('[data-who-answer]')}`); await p.evaluate(() => { const e = document.querySelector('[data-sharing]'); scrollTo(0, e.getBoundingClientRect().top + scrollY - 130) }); await shot(p, `${label}-sharing`, false)
  await p.locator('[data-diff-show]').evaluate((e) => { e.closest('details').open = true; e.scrollIntoView({ block: 'center' }) }); await p.selectOption('[data-diff-from]', '1'); await p.click('[data-diff-show]'); await wait(p); await shot(p, `${label}-diff`, false)
  await go(p, '/?submissions=1&flow=travel-request&view=time'); await p.locator('[data-perf-numbers] summary').click(); await p.locator('[data-perf-numbers]').evaluate((e) => e.scrollIntoView({ block: 'end' })); await shot(p, `${label}-numbers`, false)
})
await browser.close(); init.kill(); note('done'); process.exit(0)
