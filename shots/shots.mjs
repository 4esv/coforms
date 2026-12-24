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
async function what({ admin }) {
  const eric = people.find((p) => p.displayName === 'Eric Halvorsen') ?? admin
  const james = people.find((p) => p.displayName === 'James Caldwell'), monica = people.find((p) => p.displayName === 'Monica Alvarez')
  const quiet = (what) => (e) => note(`${what}: ${e.message.slice(0, 300)}`)
  const pick = async (p, label, text) => { const f = p.getByRole('combobox', { name: label }).last(); await f.click(); await f.fill(text).catch(async () => { await p.keyboard.type(text) }); await p.waitForTimeout(500); await p.getByRole('option').filter({ hasText: text }).first().click() }
  const choose = async (p, attr, text) => { await p.locator(`[${attr}] , button[${attr}]`).first().click().catch(quiet(attr)); await p.waitForTimeout(300); await p.getByRole('option').filter({ hasText: text }).first().click() }
  const submit = async (p) => { await p.locator('dialog button[type=submit], [role=dialog] button[type=submit]').last().click(); await p.waitForTimeout(1500) }
  const desk = await open(DESK, eric.id)
  const p = desk
  await step('deactivate', async () => {
    // Eric gets the right to reassign on every form, then James leaves.
    await go(p, '/access/roles/owner'); await shot(p, 'role-owner'); await p.locator('[data-assign-role]').click(); await pick(p, /Person, group/, 'Eric Halvorsen'); await p.locator('dialog [data-form-field]').first().click(); await p.waitForTimeout(300); await p.getByRole('option', { name: /Every form/ }).first().click(); await submit(p)
    await go(p, `/people/${james.id}`); await shot(p, 'james-movable'); await p.locator('[data-row] input[type=checkbox]').first().check({ force: true }).catch(quiet('select')); await p.locator('[data-reassign-work]').click(); await pick(p, /Assign to/, 'Nadia Rahman'); await p.locator('dialog textarea').fill('Leaves this week'); await shot(p, 'reassign'); await submit(p); await shot(p, 'reassigned')
    await p.getByRole('button', { name: /^More about/ }).click(); await p.getByRole('menuitem', { name: 'Deactivate' }).click(); await p.waitForTimeout(500); await shot(p, 'deactivate'); await submit(p); await p.waitForTimeout(1500); await shot(p, 'deactivated')
    await go(p, '/people?status=disabled'); await shot(p, 'people-disabled')
  })
  await step('permact', async () => {
    await go(p, '/forms/purchase-requisition/edit/permissions'); await p.locator('[data-add-access]').click(); await p.waitForTimeout(300); await pick(p, /Person, group/, 'Payables'); await p.getByRole('radio', { name: /Viewer/ }).check({ force: true }).catch(quiet('preset')); await shot(p, 'permissions-add'); await submit(p); await shot(p, 'permissions-added')
    const box = p.locator('[data-ability=cancel] input').last(); await box.click({ force: true }).catch(quiet('cell')); await p.waitForTimeout(1200); await shot(p, 'permissions-cell')
await go(p, '/forms/purchase-requisition/edit/permissions'); await p.locator('[data-decide]').nth(3).click(); await p.waitForTimeout(500); await shot(p, 'permissions-decide')
    await go(p, '/forms/purchase-requisition/edit/permissions?part=fields'); const cell = p.getByRole('button', { name: /^Vendor status at Department/ }); await cell.click(); await p.waitForTimeout(500); await shot(p, 'fields-cell'); await p.getByRole('option', { name: /Hidden/ }).first().click().catch(quiet('hidden')); await p.waitForTimeout(1500); await shot(p, 'fields-cell-set'); note(`focus ${await p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName)}`)
    for (const i of [1, 2, 3]) await p.locator('tbody input[type=checkbox]').nth(i).check({ force: true }).catch(quiet('field')); await p.locator('[data-step-head] button').nth(3).click(); await p.waitForTimeout(400); await shot(p, 'fields-bulk'); await p.getByRole('menuitem', { name: /^Hide/ }).click().catch(quiet('hide')); await p.waitForTimeout(1500); await shot(p, 'fields-bulk-set'); await p.reload(); await p.waitForTimeout(2000); await shot(p, 'fields-reloaded')
  })
  for (const [label, opt] of [['dark', { ...DESK, colorScheme: 'dark' }], ['phone', phone]]) await step(label, async () => {
    const q = await open(opt, eric.id); const nadia = people.find((x) => x.displayName === 'Nadia Rahman')
    for (const [name, u] of [['people', '/people'], ['person', `/people/${nadia.id}`], ['person-access', `/people/${nadia.id}?tab=access`], ['teams', '/groups?kind=teams'], ['team', '/groups/procurement'], ['access', '/access'], ['role', '/access/roles/builder'], ['check', `/access/check?person=${nadia.id}&form=purchase-requisition`], ['permissions', '/forms/purchase-requisition/edit/permissions'], ['fields', '/forms/purchase-requisition/edit/permissions?part=fields']]) { await go(q, u); await q.waitForTimeout(500); await shot(q, `${label}-${name}`) }
    if (label === 'phone') { await go(q, `/people/${nadia.id}?tab=work`); await shot(q, 'phone-work'); await go(q, '/people'); await q.locator('[data-add-person]').click(); await q.waitForTimeout(500); await shot(q, 'phone-add') }
  })
}
