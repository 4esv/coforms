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
  const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York', ...opt }); const page = await ctx.newPage()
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

const people = (await (await fetch(B + '/api/v1/auth/options')).json()).people; const who = (name) => people.find((p) => p.displayName === name)?.id ?? note(`no ${name}`)
note(`${people.length} people`)
/** Submit a copy of a request of Monica's through the API, as another browser does. */
async function submitAs(name) {
  const c = await browser.newContext(); const H = { origin: B, 'sec-fetch-site': 'same-origin' }
  const s = await (await c.request.post(B + '/api/v1/auth/demo', { data: { principal: who(name) }, headers: H })).json()
  const get = async (p) => (await c.request.get(B + p)).json()
  const post = async (type, payload) => { const a = await c.request.post(B + '/api/v1/operations', { headers: { ...H, 'x-csrf-token': s.csrfToken }, data: { id: crypto.randomUUID(), type, at: Date.now(), actor: s.principal.id, payload } }); return [a.status(), await a.json().catch(() => 0)] }
  for (const row of (await get('/api/v1/instances?starter=me&limit=60')).items) {
    const v = await get('/api/v1/instances/' + row.id), flow = await get('/api/v1/flows/' + row.flowSlug), first = flow.definition.steps[0]
    const keys = (first.fields ?? first.sections.flatMap((x) => x.fields)).map((f) => f.key), values = Object.fromEntries(keys.filter((k) => v.values[k] !== undefined).map((k) => [k, v.values[k]])), id = crypto.randomUUID()
    const a = await post('instance.started@1', { instanceId: id, flowSlug: row.flowSlug, flow: row.flowSlug, values }); if (a[0] !== 201) continue
    const n = await get('/api/v1/instances/' + id); const r = await post('instance.submitted@1', { instanceId: id, version: n.version, values }); if (r[0] !== 201) continue
    const m = await get('/api/v1/instances/' + id); note(`${name} submitted ${m.number} ${m.subject} at ${m.status.currentStep}`); break
  }
  await c.close()
}
const state = (p) => p.evaluate(() => ({ url: location.pathname + location.search, on: document.querySelector('[data-inbox-list] [aria-current]')?.innerText.replaceAll('\n', ' | '), rows: document.querySelectorAll('[data-inbox-list] [data-row]').length, tabs: [...document.querySelectorAll('[data-view-count]')].map((e) => `${e.dataset.viewCount} ${e.textContent}`).join(', '), nav: document.querySelector('[title*="assigned to you"]')?.textContent, bell: document.querySelector('[data-count]:not([data-count=""])')?.dataset.count, toast: [...document.querySelectorAll('[role=status],[role=alert]')].map((e) => e.innerText?.trim()).filter(Boolean).join(' / ').slice(0, 200), focus: document.activeElement?.dataset?.row ? 'row' : document.activeElement?.tagName }))
const tell = async (p, what) => note(`${what}: ${JSON.stringify(await state(p))}`)
const press = async (p, key, wait = 900) => { await p.keyboard.press(key); await p.waitForTimeout(wait) }
const only = ('keys,key').split(',').filter(Boolean)
const part = (name, f) => (only.length > 0 && !only.includes(name) ? undefined : step(name, f))

await part('signin', async () => {
  for (const [label, opt] of [['desk', DESK], ['dark', { ...DESK, colorScheme: 'dark' }], ['phone', phone]]) {
    const c = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York', ...opt }); const p = await c.newPage(); p.on('pageerror', (e) => note(`PAGEERROR ${e.message}`))
    await p.goto(B + '/requests/REQ-1326'); await p.waitForTimeout(2500); note(`signed out goes to ${p.url()}`); await shot(p, `${label}-choose`)
    if (label === 'desk') {
      await p.keyboard.type('security'); await p.waitForTimeout(300); await shot(p, 'desk-choose-search'); await p.keyboard.press('ArrowDown'); await shot(p, 'desk-choose-focus')
      await p.locator('input[type=search]').fill('nobody here'); await shot(p, 'desk-choose-none'); await p.locator('input[type=search]').fill('')
      await p.getByRole('button', { name: /Diane Kaplan/ }).click(); await p.waitForTimeout(3000); note(`chosen goes to ${p.url()}`); await shot(p, 'desk-chosen')
    }
    await c.close()
  }
})
await part('keyboard', async () => {
  const p = await open(DESK, who('Diane Kaplan')); await go(p, '/inbox'); await tell(p, 'inbox'); await shot(p, 'desk-inbox')
  await press(p, 'j'); await press(p, 'j'); await press(p, 'k'); await tell(p, 'after j j k'); await shot(p, 'desk-inbox-moved')
  let approved = 0
  for (let i = 0; i < 20 && approved < 5; i++) {
    await p.waitForSelector('[data-decision]', { timeout: 8000 }).catch((e) => note(e.message.slice(0, 100)))
    if (/answers? required/.test(await p.locator('[data-decision]').innerText())) { await press(p, 'e'); await tell(p, 'skipped one that needs an answer'); continue }
    await press(p, 'a', 1500); approved++; if (await p.locator('dialog[open]').count()) { note('dialog'); await shot(p, 'desk-dialog') }
    await tell(p, `approved ${approved}`); if (approved === 1 || approved === 5) await shot(p, `desk-approved-${approved}`)
  }
  await press(p, 'u', 2500); await tell(p, 'undone'); await shot(p, 'desk-undone')
  await submitAs('Monica Alvarez'); await p.waitForTimeout(2500); await tell(p, 'arrived'); await shot(p, 'desk-arrived')
  await p.getByRole('button', { name: 'Show', exact: true }).click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(600); await tell(p, 'shown'); await shot(p, 'desk-arrived-shown')
  for (let i = 0; i < 5 && !(await p.locator('[data-open=send-back]').count()); i++) await press(p, 'j'); await press(p, 'r', 700); await shot(p, 'desk-return'); await p.locator('dialog textarea').focus(); await p.keyboard.type('Add the quotation of the second vendor.'); await p.locator('dialog button[type=submit]').click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(2200); await tell(p, 'returned'); await shot(p, 'desk-returned')
  await press(p, 'Enter', 400); await tell(p, 'enter'); await press(p, 'Escape', 400); await tell(p, 'escape')
  await go(p, '/inbox?tab=others'); await shot(p, 'desk-others-empty'); await go(p, '/inbox?tab=available'); await shot(p, 'desk-available-diane')
})
await part('claim', async () => {
  const p = await open(DESK, who('James Caldwell')); await go(p, '/inbox?tab=available'); await tell(p, 'james available'); await shot(p, 'desk-available')
  await p.locator('[data-claim]').first().click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(2200); await tell(p, 'claimed'); await shot(p, 'desk-claimed'); await press(p, 'j'); await tell(p, 'after claim j')
  await go(p, '/inbox'); await tell(p, 'james assigned'); await shot(p, 'desk-assigned-james')
  await p.setViewportSize({ width: 1280, height: 800 }); await shot(p, 'lap-inbox')
  { const h = await p.locator('[role=separator]').first().boundingBox(); if (h) { await p.mouse.move(h.x + h.width / 2, 400); await p.mouse.down(); await p.mouse.move(h.x - 60, 400, { steps: 6 }); await p.mouse.up(); await tell(p, 'dragged'); await shot(p, 'lap-dragged') } } await p.locator('[data-filter=form]').first().click().catch((e) => note(e.message.slice(0, 200))); await shot(p, 'lap-filter')
})
await part('others', async () => {
  const p = await open(DESK, who('Monica Alvarez')); await go(p, '/inbox?tab=others'); await tell(p, 'monica others'); await shot(p, 'desk-others'); await go(p, '/inbox?tab=returned'); await tell(p, 'monica returned'); await shot(p, 'desk-returned-monica')
  const q = await open(DESK, who('Amara Diallo')); await go(q, '/inbox'); await shot(q, 'desk-empty'); await q.close()
  await go(p, '/notifications'); await shot(p, 'desk-notifications'); await go(p, '/notifications?show=unread&kind=returned'); await shot(p, 'desk-notifications-filter')
  await go(p, '/notifications'); await p.locator('[data-mark-all]').click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(1200); await shot(p, 'desk-notifications-read'); await go(p, '/notifications?show=unread'); await shot(p, 'desk-notifications-none')
})
await part('bell', async () => {
  const p = await open(DESK, who('Robert Lindqvist')); await go(p, '/inbox'); await tell(p, 'robert'); await shot(p, 'desk-inbox-robert')
  await p.getByRole('button', { name: /unread notification/ }).first().click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(900); await shot(p, 'desk-bell')
  await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  await p.keyboard.press('Control+k'); await p.waitForTimeout(1200); await shot(p, 'desk-menu'); await p.keyboard.type('scr'); await p.waitForTimeout(1200); await shot(p, 'desk-menu-found')
  for (const [text, name] of [['REQ-1253', 'number'], ['> theme', 'actions'], ['zzqq', 'none']]) { await p.keyboard.press('Control+a'); await p.keyboard.type(text); await p.waitForTimeout(1200); await shot(p, `desk-menu-${name}`) }
  await p.keyboard.press('Control+a'); await p.keyboard.type('Approve'); await p.waitForTimeout(900); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(700); await shot(p, 'desk-menu-decide'); await p.keyboard.press('Escape')
  await go(p, '/inbox'); await press(p, 'j'); await press(p, 'j'); await press(p, 'g', 100); await press(p, 'r', 1500); await p.keyboard.press('Control+k'); await p.waitForTimeout(1200); await shot(p, 'desk-menu-recent')
  await p.route('**/api/v1/search**', (r) => r.abort()); await p.keyboard.type('pump'); await p.waitForTimeout(1200); await shot(p, 'desk-menu-offline')
})
await part('dark', async () => {
  const p = await open({ ...LAP, colorScheme: 'dark' }, who('Priya Natarajan')); await go(p, '/inbox'); await shot(p, 'dark-inbox'); await go(p, '/notifications'); await shot(p, 'dark-notifications')
  await p.getByRole('button', { name: /unread notification/ }).first().click().catch(() => {}); await p.waitForTimeout(800); await shot(p, 'dark-bell'); await p.keyboard.press('Escape'); await p.keyboard.press('Control+k'); await p.keyboard.type('access'); await p.waitForTimeout(1200); await shot(p, 'dark-menu')
})
await part('phone', async () => {
  const p = await open(phone, who('Priya Natarajan')); await go(p, '/inbox'); await shot(p, 'phone-inbox'); await p.locator('[data-row]').first().click(); await p.waitForTimeout(1500); await shot(p, 'phone-request')
  await p.locator('[data-decision]').scrollIntoViewIfNeeded(); await p.locator('input[type=radio]').first().check({ force: true }).catch((e) => note(e.message.slice(0, 200))); await p.locator('[data-outcome]').last().click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(2200); await shot(p, 'phone-decided'); await tell(p, 'phone decided'); await p.getByRole('button', { name: 'Inbox', exact: true }).first().click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(700); await shot(p, 'phone-back')
  await go(p, '/notifications'); await shot(p, 'phone-notifications'); await p.getByRole('button', { name: 'Search', exact: true }).last().click().catch((e) => note(e.message.slice(0, 200))); await p.waitForTimeout(700); await p.keyboard.type('access'); await p.waitForTimeout(1200); await shot(p, 'phone-search')
})
await part('errors', async () => {
  const c = await browser.newContext({ locale: 'en-US', ...DESK }); const p = await c.newPage(); p.on('pageerror', (e) => note(`PAGEERROR ${e.message}`))
  let mode = 'sso'
  await p.route('**/api/v1/auth/options', (r) => r.fulfill({ json: { provider: 'sso', organization: mode === 'plain' ? '' : 'Harrowfield State University' } }))
  await p.goto(B + '/sign-in?returnTo=/requests/REQ-1326'); await p.waitForTimeout(900); await shot(p, 'desk-sso'); await p.goto(B + '/sign-in?problem=failed'); await p.waitForTimeout(700); await shot(p, 'desk-sso-failed'); mode = 'plain'; await p.goto(B + '/sign-in'); await p.waitForTimeout(700); await shot(p, 'desk-sso-plain'); await p.goto(B + '/signed-out'); await p.waitForTimeout(700); await shot(p, 'desk-signed-out')
  const q = await c.newPage(); await q.route('**/api/v1/session', (r) => r.abort()); await q.goto(B + '/inbox'); await q.waitForTimeout(2500); await shot(q, 'desk-unreachable')
  const s = await c.newPage(); await s.route('**/api/v1/session', (r) => r.fulfill({ status: 500, json: { error: 'the database does not answer' } })); await s.goto(B + '/inbox'); await s.waitForTimeout(1500); await shot(s, 'desk-500')
  const d = await open(DESK, who('Diane Kaplan')); await go(d, '/no/such/page'); await shot(d, 'desk-404'); await go(d, '/inbox'); await d.context().clearCookies(); await press(d, 'j'); await d.waitForTimeout(4000); await shot(d, 'desk-session-ended')
  const f = await open(phone, who('Diane Kaplan')); await go(f, '/no/such/page'); await shot(f, 'phone-404')
})
await part('keys', async () => {
  const p = await open(DESK, who('Robert Lindqvist')); await go(p, '/inbox'); await press(p, 'g', 120); await press(p, 'r', 1500); note(`g r leads to ${p.url()} dialogs ${await p.locator('dialog[open]').count()}`)
  await press(p, 'g', 120); await press(p, 'i', 1500); note(`g i leads to ${p.url()}`); await press(p, 'r', 700); note(`r opens ${await p.locator('dialog[open]').count()} dialog`); await p.keyboard.press('Escape'); await p.waitForTimeout(300)
  await p.keyboard.press('Control+k'); await p.waitForTimeout(800); await p.keyboard.type('Reports'); await p.waitForTimeout(1200); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(900); note(`menu leads to ${p.url()}`)
  await p.locator('[data-account]').first().click(); await p.locator('[data-logout]').click(); await p.waitForTimeout(1800); note(`sign out leads to ${p.url()} ${await p.locator('h1').innerText()}`)
})
await part('key', async () => {
  const k = spawn('node', ['cli/main.ts', 'serve', '--config', '/tmp/c.toml', '--public-url', 'http://localhost:8091', '--http-addr', 'localhost:8091', '--demo-key', 'sesame-open'], { env: { ...env, COFORMS_PUBLIC_URL: 'http://localhost:8091' }, stdio: ['ignore', 'pipe', 'pipe'] }); k.stderr.on('data', (d) => note(`key server: ${d}`.slice(0, 300)))
  const K = 'http://localhost:8091'; for (let i = 0; i < 40; i++) { try { if ((await fetch(K + '/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
  for (const [label, opt] of [['desk', DESK], ['phone', phone]]) {
    const c = await browser.newContext({ locale: 'en-US', ...opt }); const p = await c.newPage(); await p.goto(K + '/inbox'); await p.waitForTimeout(1500); await shot(p, `${label}-key`)
    await p.locator('input[type=password]').fill('wrong'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); await shot(p, `${label}-key-wrong`); note(p.url())
    await p.locator('input[type=password]').fill('sesame-open'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); note(`key leads to ${p.url()} ${await p.locator('h1').innerText()}`); await p.getByRole('button', { name: /James Caldwell/ }).click(); await p.waitForTimeout(2500); note(`then ${p.url()}`)
  }
  k.kill()
})
await browser.close(); init.kill(); note('done'); process.exit(0)
