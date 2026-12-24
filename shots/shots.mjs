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

const idle = (p) => p.waitForLoadState('networkidle').catch(() => {})
const owner = await person('Dilys Morgan', DESK)
const rows = (await api(owner, '/api/v1/instances?limit=100')).items
const find = async (flow, text) => { for (const r of rows.filter((r) => r.flowSlug === flow)) { const c = await api(owner, `/api/v1/instances/${r.id}/comments`); if (c.comments?.some((x) => x.text.includes(text))) return r } }
const fair = await find('travel-request', 'leaflets'), models = await find('travel-request', 'three nights'), bridge = (await api(await person('Leilani Kahale', DESK), '/api/v1/instances?limit=100')).items.find((r) => r.flowSlug.includes('proposal'))
note(`fair ${fair?.id} models ${models?.id} bridge ${bridge?.id}`)
const at = (r) => `${B}/?flow=${r.flowSlug}&instance=${r.id}`
const talk = (p) => p.locator('[data-conversation]')
const toTalk = async (p) => { await talk(p).scrollIntoViewIfNeeded(); await p.waitForTimeout(300) }

await step('home', async () => { for (const [l, o] of [['phone', phone], ['desk', DESK]]) { const p = await person('Owen Trask', o); await idle(p); await shot(p, `${l}-home-owen`); await p.goto(B + '/?submissions=1'); await idle(p); await shot(p, `${l}-list-owen`, false); await p.context().close() } })
await step('read', async () => { for (const [l, o] of [['phone', phone]]) {
  const p = await person('Arjun Pillai', o); await p.goto(at(fair)); await idle(p); await shot(p, `${l}-fair-arjun`); if (l.startsWith('phone')) { await toTalk(p); await shot(p, `${l}-fair-talk`, false) } await p.context().close() } })
await browser.close(); init.kill(); note('done'); process.exit(0)
