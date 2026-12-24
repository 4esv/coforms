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
await step('chooser', async () => { const p = await person(null, phone); await shot(p, 'phone-chooser'); const d = await person(null, DESK); await shot(d, 'desk-chooser') })
for (const [label, opt, dark] of [['phone', phone], ['desk', DESK], ['phonedark', { ...phone, colorScheme: 'dark' }, true]]) {
  await step(label, async () => {
    const p = await person('Dilys Morgan', opt)
    await shot(p, `${label}-home`)
    const flows = await api(p, '/api/v1/flows'); if (label === 'phone') note(JSON.stringify(flows).slice(0, 900))
    const list = await api(p, '/api/v1/instances?limit=100'); const rows = list.items ?? list.rows ?? list.instances ?? []
    if (label === 'phone') note(`${rows.length} rows; ${JSON.stringify(rows[0]).slice(0, 700)}`)
    const go = async (u, name, full) => { await p.goto(B + u); await p.waitForLoadState('networkidle').catch(() => {}); await shot(p, `${label}-${name}`, full) }
    await go('/?submissions=1', 'submissions')
    await go('/?submissions=1&flow=travel-request&view=board', 'board', false)
    const slug = (r) => r.flowSlug ?? ''
    const w = rows.find((r) => /exhibit|proposal/.test(slug(r)) && r.state !== 'done') ?? rows[0]
    if (w) await go(`/?flow=${slug(w)}&instance=${w.id ?? w.instanceId}`, 'submission')
    await go('/?flow=travel-request&builder=1', 'builder', false)
    if (dark) return
    await go('/?forms=1', 'forms'); await go('/?flow=incident-report', 'start-incident'); await go('/?flow=travel-request', 'start-travel')
    await go('/?new=1', 'new'); await go('/?users=1', 'people'); await go('/?teams=1', 'teams'); await go('/?changes=1', 'activity'); await go('/?queue=1', 'queue'); await go('/?templates=1', 'templates')
  })
}
await step('approver', async () => {
  for (const [who, re, name] of [['Rosalind Pike', /travel|purchase/, 'approve'], ['Hana Watabe', /exhibit/, 'committee'], ['Marcus Adeyemi', /exhibit/, 'committee2']]) for (const [l, o] of [['phone', phone], ['desk', DESK]]) {
    const p = await person(who, o); const list = await api(p, '/api/v1/instances?limit=100'); const rows = list.items ?? []
    const mine = rows.filter((r) => re.test(r.flowSlug) && r.state === 'waiting'); const done = rows.find((r) => re.test(r.flowSlug) && r.state === 'done')
    note(`${who}: ${rows.length} rows, ${mine.length} open ${JSON.stringify(mine[0] ?? {}).slice(0, 300)}`)
    if (mine[0]) { await p.goto(`${B}/?flow=${mine[0].flowSlug}&instance=${mine[0].id}`); await p.waitForLoadState('networkidle').catch(() => {}); await shot(p, `${l}-${name}`)
      const c = p.getByRole('button', { name: /^(Claim|Take)/ }).first(); if (await c.count()) { await c.click(); await p.waitForTimeout(1200); await shot(p, `${l}-${name}-claimed`) } }
    if (done && l === 'phone') { await p.goto(`${B}/?flow=${done.flowSlug}&instance=${done.id}`); await p.waitForLoadState('networkidle').catch(() => {}); await shot(p, `${l}-${name}-done`) }
    await p.context().close()
  }
})
await step('two', async () => {
  const a = await person('Dilys Morgan', DESK), b = await person('Dilys Morgan', phone)
  await a.goto(B + '/?flow=travel-request&builder=1'); await b.goto(B + '/?flow=travel-request&builder=1'); await a.waitForTimeout(2500)
  await shot(a, 'two-builder-desk', false); await shot(b, 'two-builder-phone', false)
})
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }
createServer((q, r) => { const path = q.url.split('?')[0]; const f = join('/tmp/preview-site', path === '/' ? 'index.html' : path); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream', 'content-security-policy': "default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:" }); r.end(readFileSync(f)) }).listen(8091)
for (const [label, opt] of [['phone', phone], ['desk', DESK]]) await step(`page-${label}`, async () => {
  const c = await browser.newContext(opt); const p = await c.newPage()
  p.on('pageerror', (e) => note(`PAGEERROR edition ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') note(`edition console ${m.text().slice(0, 300)}`) })
  const t = Date.now(); await p.goto('http://localhost:8091/'); await shot(p, `edition-${label}-loading`, false)
  await p.waitForSelector('iframe', { timeout: 60000 }); await p.waitForTimeout(3000); note(`edition ${label} ready ${Date.now() - t}`)
  await shot(p, `edition-${label}`, false)
  await p.getByRole('button', { name: /side by side/i }).first().click(); await p.waitForTimeout(3000); await shot(p, `edition-${label}-two`, false)
  await p.getByRole('button', { name: /^Mail/ }).or(p.getByRole('tab', { name: /^Mail/ })).first().click(); await shot(p, `edition-${label}-mail`, false)
})
await browser.close(); init.kill(); note('done'); process.exit(0)
