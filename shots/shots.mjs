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
// Who is who: an administrator, and the people who have work.
const scout = await open(DESK)
const session = await api(scout, '/api/v1/session'); const people = session.people ?? []
note(`${people.length} people`)
const work = []
for (const person of people) {
  const c = await browser.newContext(); const at = async (u) => (await c.request.get(B + u)).json()
  await c.request.post(B + '/api/v1/auth/demo', { data: { principal: person.id }, headers: { origin: B, 'sec-fetch-site': 'same-origin' } })
  const s = await at('/api/v1/session'); const free = await at('/api/v1/inbox?tab=available'); const held = await at('/api/v1/inbox?tab=my'); await c.close()
  const admin = s.grants?.some((g) => g.scopes.includes('org.grants')); work.push({ ...person, admin, items: [...(held ?? []), ...(free ?? [])] })
  note(`${person.displayName} ${person.title} admin=${admin} ${work.at(-1).items.length} items`)
}
const admin = work.find((p) => p.admin) ?? work[0]
const busy = work.filter((p) => !p.admin).sort((a, b) => b.items.length - a.items.length)
await what({ B, open, shot, step, api, go, note, admin, busy, work, phone, DESK, LAP })
await browser.close(); init.kill(); note('done'); process.exit(0)
async function what({ admin, busy }) {
  const find = async (p, f) => ((await api(p, '/api/v1/instances?limit=200')).items ?? []).find(f)
  let open1, group, rejected, done
  await step('desk', async () => {
    const p = await open(DESK, admin.id)
    open1 = await find(p, (r) => r.state === 'waiting' && r.stepIndex > 1); rejected = await find(p, (r) => r.result === 'rejected'); done = await find(p, (r) => r.state === 'done' && !r.result)
    await go(p, '/requests'); await shot(p, 'desk-requests')
    await go(p, '/requests?view=overdue'); await p.locator('[data-row]').nth(1).click({ position: { x: 700, y: 10 } }).catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(1200); await shot(p, 'desk-requests-preview')
    await go(p, '/requests'); for (const i of [1, 2, 3]) await p.locator('[data-row] input[type=checkbox]').nth(i).check({ force: true }).catch((e) => note(`check ${e.message.slice(0, 200)}`)); await shot(p, 'desk-requests-selected'); await p.getByRole('button', { name: 'Approve', exact: true }).click().catch((e) => note(e.message.slice(0, 160))); await shot(p, 'desk-bulk-approve'); await p.locator('dialog button[type=submit]').last().click().catch((e) => note(e.message.slice(0, 160))); await p.waitForTimeout(1500); await shot(p, 'desk-bulk-after')
    await go(p, '/requests?status=overdue'); await p.locator('[data-save-view]').click().catch((e) => note(e.message.slice(0, 160))); await p.locator('dialog input').first().fill('Late this week').catch((e) => note(e.message.slice(0, 160))); await p.locator('dialog button[type=submit]').last().click().catch((e) => note(e.message.slice(0, 160))); await p.waitForTimeout(1200); await shot(p, 'desk-saved-view')
    await go(p, '/requests'); await p.getByRole('button', { name: 'Columns' }).click(); await shot(p, 'desk-columns')
    await go(p, '/requests?q=zzzz'); await shot(p, 'desk-noresult')
    await go(p, '/requests'); await p.keyboard.press('Control+k'); await p.waitForTimeout(600); await shot(p, 'desk-command'); await p.keyboard.type(open1?.starter.displayName.split(' ')[0] ?? 'a'); await p.waitForTimeout(900); await shot(p, 'desk-command-found')
    await go(p, '/requests'); await p.locator('[data-account]').first().click(); await shot(p, 'desk-account')
    if (open1) { await go(p, `/requests/${open1.id}`); await shot(p, 'desk-request-admin') }
    if (rejected) { await go(p, `/requests/${rejected.id}?panel=activity`); await shot(p, 'desk-request-rejected') }
    if (done) { await go(p, `/requests/${done.id}`); await shot(p, 'desk-request-done') }
  })
  const actor = busy[0], other = busy[1]
  for (const [label, opt] of [['desk', DESK], ['lapdark', { ...LAP, colorScheme: 'dark' }], ['phone', phone], ['phonedark', { ...phone, colorScheme: 'dark' }]]) await step(label, async () => {
    const p = await open(opt, actor.id)
    await go(p, '/requests?view=assigned'); await shot(p, `${label}-assigned`)
    const mine = actor.items.slice(0, label === 'desk' ? 3 : 1)
    for (const [i, item] of mine.entries()) { await go(p, `/requests/${item.instanceId}`); await shot(p, `${label}-act${i}`) }
    if (label === 'desk') {
      await go(p, `/requests/${mine[0].instanceId}?panel=comments`); await shot(p, 'desk-comments')
      await p.locator('[data-open=send-back]').first().click().catch((e) => note(`return ${e.message.slice(0, 160)}`)); await shot(p, 'desk-return')
      await go(p, '/inbox'); await shot(p, 'desk-later')
      await p.getByRole('button', { name: /Notifications/ }).click().catch((e) => note(e.message.slice(0, 160))); await shot(p, 'desk-notifications')
      await go(p, '/requests'); await p.keyboard.press('j'); await p.keyboard.press('j'); await p.keyboard.press('Space'); await p.waitForTimeout(900); await shot(p, 'desk-keyboard'); await p.keyboard.press('?'); await shot(p, 'desk-shortcuts')
      await go(p, '/requests'); await p.waitForFunction(() => document.documentElement.dataset.offlineReady === 'true', null, { timeout: 8000 }).catch((e) => note(`offline ${e.message.slice(0, 160)}`)); await p.reload(); await p.waitForTimeout(1500); await p.context().setOffline(true); await p.goto(B + '/requests').catch((e) => note(`offline goto ${e.message.slice(0, 200)}`)); await p.waitForTimeout(2500); await shot(p, 'desk-offline'); await p.goto(B + '/forms').catch((e) => note(`offline goto ${e.message.slice(0, 200)}`)); await p.waitForTimeout(1500); await shot(p, 'desk-offline-other'); await p.context().setOffline(false)
    }
    if (label === 'phone') {
      await go(p, '/requests'); await shot(p, 'phone-requests')
      await go(p, `/requests/${mine[0].instanceId}?panel=overview`); await shot(p, 'phone-approvals')
      await go(p, `/requests/${mine[0].instanceId}?panel=activity`); await shot(p, 'phone-activity')
      await p.getByRole('button', { name: 'More', exact: true }).last().click().catch((e) => note(e.message.slice(0, 200))); await shot(p, 'phone-nav')
      await go(p, `/requests/${mine[0].instanceId}`); await p.locator('[data-open=send-back], [data-outcome=reject]').first().click().catch((e) => note(e.message.slice(0, 200))); await shot(p, 'phone-return')
    }
    if (label === 'lapdark') { await go(p, '/requests'); await shot(p, 'lapdark-requests') }
  })
  await step('decide', async () => {
    const p = await open(DESK, (other ?? actor).id); const item = (other ?? actor).items[0]
    await go(p, `/requests/${item.instanceId}`); await p.locator('[data-decision] button').last().click(); await p.waitForTimeout(2500); await shot(p, 'desk-after-decision')
    await go(p, '/requests/nothing-here'); await shot(p, 'desk-notfound')
  })
  const d = spawnSync('node_modules/.bin/vite', ['build', '--config', 'interface/web/vite.config.ts', '--mode', 'development'], { encoding: 'utf8' }); note(`dev build ${d.status} ${(d.stdout + d.stderr).slice(-300)}`)
  await step('patterns', async () => { const p = await open(DESK, admin.id); await go(p, '/dev/patterns'); await shot(p, 'desk-patterns'); await p.setViewportSize({ width: 1440, height: 5200 }); await shot(p, 'desk-patterns-long') })
}
