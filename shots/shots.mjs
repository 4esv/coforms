import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const B = 'http://localhost:8080'
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_PUBLIC_URL: B, TZ: 'America/New_York' }
const init = spawn('node', ['cli/main.ts', 'init', '--config', '/tmp/c.toml', '--public-url', B, '--admin-email', 'admin@example.org', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
init.stderr.on('data', (d) => note(`server: ${d}`.slice(0, 300)))
for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
const sh = (...a) => { const r = spawnSync(a[0], a.slice(1), { env, encoding: 'utf8' }); note(`$ ${a.join(' ')} -> ${r.status}\n${(r.stdout + r.stderr).slice(-900)}`) }
sh('node', 'cli/main.ts', 'seed', 'demo', '--profile', 'organization', '--config', '/tmp/c.toml')
const browser = await chromium.launch()
const phone = { ...devices['iPhone 14'], reducedMotion: 'reduce' }; delete phone.defaultBrowserType
let n = 0
async function open(opt = phone) {
  const ctx = await browser.newContext(opt); const page = await ctx.newPage(); page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => note(`PAGEERROR ${page.url()} ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error') note(`console ${page.url()} ${m.text().slice(0, 200)}`) })
  return page
}
const settle = async (p) => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(700) }
async function shot(p, name) {
  await settle(p); const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  await p.screenshot({ path: join(OUT, f), type: 'jpeg', quality: 60 })
  note(`--- ${f} ${p.url()}\n${(await p.locator('body').innerText()).slice(0, 1500)}`)
}
async function step(name, f) { try { await f(); note(`STEP ${name} OK`) } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 600)}`); for (const c of browser.contexts()) for (const p of c.pages()) if (!p.isClosed()) await shot(p, `fail-${name}`).catch(() => {}) } }
const me = await open()
await step('choose', async () => { await me.goto(B); await shot(me, 'choose') })
const be = async (name) => {
  if (await me.locator('[data-demo-switch]').count()) { await me.locator('[data-demo-switch]').click(); await me.locator('[data-demo-person]', { hasText: name }).click() }
  else await me.getByText(name).first().click()
  await me.locator('[data-demo-switch]', { hasText: name }).waitFor({ state: 'attached' }); await settle(me)
}
const home = async () => { await me.locator('nav').getByText('Home', { exact: true }).click(); await settle(me) }
const card = (...words) => words.reduce((l, w) => l.filter({ hasText: w }), me.locator('main a')).first()
await step('dilys', async () => { await be('Dilys Morgan') })
await step('7 build', async () => {
  await me.locator('nav').getByText('Forms', { exact: true }).click(); await settle(me)
  await me.getByText('New form').first().click(); await settle(me)
  await me.locator('main input[type=text], main input:not([type])').first().fill('Key request')
  await me.locator('[data-shape]').nth(1).click(); note(await me.locator('main button').allInnerTexts().then((t) => t.join('|')))
  await me.getByRole('button', { name: /create|build|start/i }).first().click(); await settle(me)
  const two = await open(); await two.goto(B); await two.getByText('Administrator').first().click(); await settle(two)
  await two.locator('nav').getByText('Forms', { exact: true }).click(); await shot(two, 'admin-forms')
  await two.locator('main a[href*="key-request"]').filter({ hasText: 'Edit the form' }).click(); await settle(two); await shot(two, 'admin-opens'); await shot(me, 'dilys-sees-admin'); await settle(two)
  await two.getByRole('button', { name: 'Add field' }).first().click(); await two.locator('[data-add-control=date]').click(); await two.keyboard.type('When do you need it?'); await shot(two, 'admin-added'); await shot(me, 'dilys-sees')
  await me.locator('main').getByText('2. Approval').first().click(); await me.locator('[data-open-step]').click(); await shot(me, 'step-settings')
  note(await me.locator('[data-add-target]').innerText()); await me.locator('[data-add-target]').selectOption({ label: 'Managers' }); await shot(me, 'step-manager'); await me.locator('[data-close-panel]').click()
  await me.locator('[data-publish]').first().click(); await settle(me)
  await me.locator('[data-publish-starter]').selectOption({ label: 'All Staff (group)' }).catch(async () => { note(await me.locator('[data-publish-starter]').innerText()); await me.locator('[data-publish-starter]').selectOption({ index: 1 }) })
  await shot(me, 'publish-pick'); await me.locator('dialog').getByRole('button', { name: 'Publish' }).click(); await shot(me, 'published')
  await be('Arjun Pillai'); await me.locator('nav').getByText('Forms', { exact: true }).click(); await shot(me, 'arjun-forms')
  await me.locator('main a[href*="key-request"]').first().click(); await shot(me, 'arjun-key')
  for (const f of await me.locator('main form input[type=text], main form textarea, main form input:not([type])').all()) await f.fill('The workshop key').catch(() => {})
  for (const f of await me.locator('main form input[type=date]').all()) await f.fill('2027-01-11')
  await me.locator('.action-bar button').first().click(); await shot(me, 'arjun-key-sent')
  await be('Owen Trask'); await home(); await shot(me, 'owen-gets-key'); await me.locator('main a').filter({ hasText: 'Key request' }).first().click(); await settle(me); await me.locator('[data-outcome=approve]').click(); await shot(me, 'owen-approves-key'); await be('Dilys Morgan')
})
await step('8 see', async () => { await me.locator('nav').getByText('Submissions', { exact: true }).click(); await shot(me, 'final-list'); await me.locator('main select').filter({ hasText: 'All forms' }).selectOption({ label: 'Travel request' }); await shot(me, 'form-filter'); await me.locator('main').getByText('Over time', { exact: true }).click(); await shot(me, 'over-time'); await me.locator('nav').getByText('Activity', { exact: true }).click(); await shot(me, 'last-activity') })
await browser.close(); init.kill(); process.exit(0)
