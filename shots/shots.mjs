import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { chromium, devices } from 'playwright'
import pg from 'pg'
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

for (const [label, opt] of [['phone', phone], ['desk', DESK], ['phonedark', { ...phone, colorScheme: 'dark' }]]) {
  await step(label, async () => {
    const p = await person('Dilys Morgan', opt)
    const go = async (u) => { await p.goto(B + u); await p.waitForLoadState('networkidle').catch(() => {}) }
    if (label !== 'desk') { await p.locator('.account').click(); await shot(p, `${label}-menu`, false); await p.locator('[data-menu-connections]').scrollIntoViewIfNeeded(); await p.locator('[data-menu-connections]').click(); await p.waitForTimeout(900) } else await go('/?connections=1'); await shot(p, `${label}-connections`)
    if (label !== 'phonedark') {
      await p.locator('[data-connection-try]').first().click(); await p.waitForTimeout(800); await shot(p, `${label}-try`, false); await p.getByRole('button', { name: 'Close' }).last().click()
      await p.locator('[data-connection-add=chat]').click(); await p.locator('[data-connection-url]').fill('https://hooks.slack.com/services/T0/B0/zzz'); await p.locator('[data-connection-purpose]').click(); await shot(p, `${label}-add-chat`)
      note(`${label} chat address kept: ${await p.locator('[data-connection-url]').inputValue()}`)
      await go('/?connections=1&add=webhook'); await p.locator('[data-connection-url]').fill('https://hooks.museum.example/coforms'); await p.locator('[data-connection-purpose]').fill('Tells the archive about a finished form'); await p.locator('[data-connection-name]').fill(`Archive ${label}`)
      await shot(p, `${label}-add-webhook`)
      await go('/?connections=1&add=api'); await shot(p, `${label}-add-api`)
    }
    if (label !== 'desk') return
    const list = await api(p, '/api/v1/instances?limit=100'); const rows = (list.items ?? []).filter((r) => r.flowSlug === 'travel-request')
    for (const r of rows) { const c = await api(p, `/api/v1/instances/${r.id}/calls`); if (c.length) { await go(`/?flow=travel-request&instance=${r.id}`); if (label !== 'desk') await p.locator('[data-calls] summary').first().click(); await p.locator('[data-calls]').scrollIntoViewIfNeeded(); await shot(p, `${label}-sent`, false); if (label !== 'phonedark') { const db = new pg.Client(env.COFORMS_DATABASE_URL); await db.connect(); await db.query("update outbox set status = 'failed', attempts = 5, last_error = 'http 503' where id = $1", [c[0].id]); await go(`/?flow=travel-request&instance=${r.id}`); await p.locator('[data-calls]').scrollIntoViewIfNeeded(); await shot(p, `${label}-failed`, false); await p.locator('[data-call-retry]').click(); await p.waitForTimeout(1200); await p.locator('[data-calls]').scrollIntoViewIfNeeded(); await shot(p, `${label}-retried`, false); await db.query("update outbox set status = 'suppressed' where id = $1", [c[0].id]); await db.end() } break } }
    await go('/?flow=travel-request&builder=1')
    await p.locator('[data-sheet=manager] [data-select-step]').click(); await p.waitForTimeout(500)
    if (label === 'desk') await p.locator('[data-panel-tab=step]').click()
    else if (!(await p.locator('.b-panel.is-open').count())) await p.getByRole('button', { name: 'Step settings' }).first().click()
    await p.locator('[data-group=calls]').scrollIntoViewIfNeeded().catch((e) => note(e.message.slice(0, 200))); await shot(p, `${label}-builder-chat`, false)
    if (label === 'phonedark') return
    await p.locator('[data-call-add]').selectOption({ index: 1 }); await p.waitForTimeout(700)
    await p.locator('[data-param-insert]').first().selectOption('total'); await p.waitForTimeout(500)
    note(`${label} text: ${await p.locator('[data-param-text]').first().inputValue()}`)
    await p.locator('[data-call]').last().scrollIntoViewIfNeeded(); await shot(p, `${label}-builder-two`, false)
    const d = await api(p, '/api/v1/flows/travel-request'); note(`calls: ${JSON.stringify((d.draft ?? d.definition).steps[1].calls).slice(0, 900)}`)
  })
}
await browser.close(); init.kill(); note('done'); process.exit(0)
