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
export { }
const scout = await open(DESK)
const session = await api(scout, '/api/v1/session'); const people = session.people ?? []
note(`${people.length} people`)
const admin = { id: session.principal.id }
await what()
await browser.close(); init.kill(); note('done'); process.exit(0)
async function what() {
  const who = Object.fromEntries(people.map((p) => [p.displayName, p.id]))
  const eric = who['Eric Halvorsen'] ?? admin.id
  const make = async (page, slug, title) => note(`create ${slug} ${JSON.stringify(await page.evaluate(async ([slug, title]) => { const s = await (await fetch('/api/v1/session')).json(); const r = await fetch('/api/v1/flows', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': s.csrfToken }, body: JSON.stringify({ slug, title }) }); return [r.status, (await r.text()).slice(0, 200)] }, [slug, title]))}`)
  const saved = (p) => p.waitForFunction(() => document.querySelector('[data-save]')?.dataset.save === 'saved', null, { timeout: 8000 }).catch(() => note('not saved in 8 s'))
  const def = (p, slug) => api(p, `/api/v1/flows/${slug}/draft`)
  const say = async (p, slug) => { const d = (await def(p, slug)).definition; note(JSON.stringify((d?.steps ?? []).map((s) => (s.sections ?? [{ key: '', fields: s.fields ?? [] }]).map((x) => `${x.key}: ${x.fields.map((f) => `${f.key}/${f.control}${f.required ? '*' : ''}`).join(' ')}`)))) }

  await step('insert', async () => {
    const p = await open(DESK, eric); await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await go(p, '/forms/purchase-requisition/edit/fields')
    await p.locator('[data-canvas-field=total]').hover(); await p.locator('[data-canvas-field=total] > button').first().click(); await p.waitForTimeout(500); await shot(p, 'insert-menu')
    await p.keyboard.type('yes'); await p.waitForTimeout(200); await p.keyboard.press('Enter'); await p.waitForTimeout(300); await p.locator('[data-label-input]').fill('Is the price fixed?'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await shot(p, 'insert-done')
    await p.locator('[data-add-rule]').first().scrollIntoViewIfNeeded().catch(() => {}); await p.locator('section[aria-label=Conditions] button').first().click(); await p.locator('[data-add-rule]').click(); await p.waitForTimeout(400); await shot(p, 'rule-new')
    await saved(p); await p.locator('[data-canvas-field=is_the_price_fixed] [data-focus-key]').click(); await p.keyboard.press('Control+c'); await p.waitForTimeout(300)
    await p.locator('[data-step=department_approval]').first().click(); await p.waitForTimeout(400); await shot(p, 'step2'); await p.locator('[data-show-earlier]').click(); await p.waitForTimeout(400); await shot(p, 'step2-shown')
    await saved(p); await say(p, 'purchase-requisition')
    await p.locator('[data-add-step]').click(); await p.waitForTimeout(500); await shot(p, 'step-new'); await p.locator('[data-show-earlier]').click(); await p.waitForTimeout(500); await saved(p); await shot(p, 'step-new-shown')
    await make(p, 'copy-target', 'Copy target'); await go(p, '/forms/copy-target/edit/fields'); await p.keyboard.press('Control+v'); await p.waitForTimeout(500); await saved(p); await shot(p, 'pasted'); await say(p, 'copy-target')
    for (const tab of ['workflow', 'versions', 'test']) { await go(p, `/forms/purchase-requisition/edit/${tab}`); await p.waitForTimeout(600); await shot(p, `tab-${tab}`) }
    const m = await open(DESK, who['Monica Alvarez']); await go(m, '/forms/purchase-requisition/edit/fields'); await m.waitForTimeout(500); await shot(m, 'viewer')
  })
}
