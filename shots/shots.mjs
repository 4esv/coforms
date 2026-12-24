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

const F = '/forms/purchase-requisition'
const scout = await open(DESK)
const session = await api(scout, '/api/v1/session'); const people = session.people ?? []
const by = (name) => people.find((p) => p.displayName === name)?.id
const eric = by('Eric Halvorsen'), angela = by('Angela Whitfield'), monica = by('Monica Alvarez')
note(`eric ${eric} angela ${angela} monica ${monica}`)
const tryto = (what, f) => f().catch((e) => note(`MISS ${what}: ${e.message.split('\n').slice(0, 6).join(' | ').slice(0, 500)}`))
const text = (p, key, value) => p.locator(`[data-field-row=${key}] input, [data-field-row=${key}] textarea`).first().fill(value)
const pick = async (p, label, option) => { await p.getByRole('combobox', { name: label }).or(p.getByRole('button', { name: label })).first().click(); await p.waitForTimeout(300); await p.getByRole('option', { name: option }).first().click() }
const date = async (p, key, value) => { const i = p.locator(`[data-field-row=${key}] input`).first(); await i.fill(value); await i.press('Enter'); await i.press('Tab') }
const number = async (p, key, value) => { const i = p.locator(`[data-field-row=${key}] input`).first(); await i.fill(String(value)); await i.press('Tab') }
async function lines(p, list) {
  for (const [i, line] of list.entries()) {
    if (i > 0) await p.locator('[data-add-row=lines]').click()
    for (const [c, value] of line.entries()) { const cell = p.locator(`[data-cell="${i}.${c}"] input`); await cell.fill(String(value)); await cell.press('Tab') }
  }
}
const LINES = [['Benchtop fatigue testing frame, 25 kN', 1, 18450], ['Hydraulic grips, wedge type, pair', 2, 1275.5], ['Load cell calibration kit with certificate', 1, 940], ['On-site installation and operator training', 3, 620]]
async function purchase(p) {
  await text(p, 'title', 'Fatigue testing frame for the structures laboratory')
  await pick(p, 'Department', 'Civil Engineering')
  await date(p, 'needed_by', '2027-02-15')
  await text(p, 'delivery_location', 'Structures laboratory, loading dock B')
  await text(p, 'vendor_name', 'Meridian Test Systems')
  await p.getByRole('radio', { name: 'Active vendor' }).click()
}

await step('look', async () => {
  const p = await open(DESK, angela)
  await go(p, `${F}/edit/workflow`); await p.waitForSelector('[data-diagram]', { timeout: 15000 }); await shot(p, 'workflow')
  await tryto('select', () => p.locator('[data-node=procurement_review]').click()); await shot(p, 'workflow-procurement')
  await tryto('fit', () => p.getByRole('button', { name: 'Fit', exact: true }).click()); await shot(p, 'workflow-fit')
  await tryto('keys', async () => { await p.locator('[data-node=procurement_review]').focus(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(300) }); await shot(p, 'workflow-keyboard')
  await go(p, `${F}/edit/workflow?view=table`); await shot(p, 'workflow-table')
  await go(p, `${F}/edit/test`); await shot(p, 'test-form')
  await go(p, `${F}/edit/versions`); await shot(p, 'versions')
})
await step('change', async () => {
  const p = await open(DESK, eric)
  await go(p, `${F}/edit/workflow`); await p.waitForSelector('[data-diagram]', { timeout: 15000 })
  // A new step over 50,000, between finance and the vice president.
  await tryto('add', () => p.locator('[data-add-step="4"]').click()); await p.waitForTimeout(400)
  await tryto('name', async () => { await p.locator('[data-step-name] input, input[data-step-name]').first().fill('Budget committee'); await p.keyboard.press('Enter') })
  await p.waitForTimeout(500); await shot(p, 'step-added')
  await tryto('skip', () => p.locator('[data-edit-skip]').click()); await p.waitForTimeout(500); await shot(p, 'condition-empty')
  const row = p.locator('dialog [data-condition-row]').first()
  await tryto('field', async () => { await row.locator('button').first().click(); await p.waitForTimeout(300); await shot(p, 'condition-fields'); await p.getByRole('option', { name: /Total including/ }).first().click() })
  await tryto('op', async () => { await row.getByRole('combobox', { name: 'Comparison' }).click(); await p.waitForTimeout(300); await p.getByRole('option', { name: 'is at most' }).click() })
  await tryto('value', async () => { const f = p.locator('dialog [data-condition-row]').first().getByRole('spinbutton'); await f.fill('50000'); await f.press('Tab') })
  await p.waitForTimeout(300); await shot(p, 'condition-filled')
  await tryto('group', () => p.getByRole('button', { name: 'Add group' }).click()); await p.waitForTimeout(300); await shot(p, 'condition-group')
  await tryto('ungroup', () => p.getByRole('button', { name: 'Remove group' }).click())
  await tryto('ts', () => p.getByRole('radio', { name: 'TypeScript' }).click()); await p.waitForTimeout(300); await shot(p, 'condition-typescript')
  await tryto('bad ts', async () => { await p.locator('dialog textarea').fill('data.total <='); await p.getByRole('button', { name: 'Save condition' }).click(); await p.waitForTimeout(2500) }); await shot(p, 'condition-refused')
  await tryto('rows', () => p.getByRole('radio', { name: 'Builder' }).click())
  await tryto('save', () => p.getByRole('button', { name: 'Save condition' }).click()); await p.waitForTimeout(1500); await shot(p, 'condition-saved')
  // Who acts: the vice president in the place of the manager.
  await tryto('assignee', async () => {
    const box = p.getByRole('combobox', { name: /Who acts on it/ }); await box.click(); await p.waitForTimeout(400); await shot(p, 'assignee-menu')
    await box.fill('Catherine'); await p.waitForTimeout(500); await p.getByRole('option', { name: /Catherine Brandt/ }).first().click()
    await p.getByRole('button', { name: /Remove Requester/ }).first().click()
  })
  await p.keyboard.press('Escape'); await p.waitForTimeout(500)
  await tryto('due', async () => { const f = p.getByLabel('Due after', { exact: true }); await f.fill('3'); await f.press('Tab') })
  await tryto('remind', async () => { const f = p.getByLabel('Remind every', { exact: true }); await f.fill('1'); await f.press('Tab') })
  await tryto('late', async () => { const box = p.getByRole('combobox', { name: /When late/ }); await box.click(); await box.fill('Angela'); await p.waitForTimeout(500); await p.getByRole('option', { name: /Angela Whitfield/ }).first().click() })
  await p.keyboard.press('Escape'); await p.waitForTimeout(1200); await shot(p, 'step-done')
  await tryto('tall', async () => { await p.setViewportSize({ width: 1440, height: 1900 }); await p.waitForTimeout(400); await shot(p, 'step-done-tall'); await p.setViewportSize(DESK.viewport) })
  // Test it with two amounts.
  await go(p, `${F}/edit/test`)
  const amount = async (value, name) => {
    await tryto(`amount ${value}`, async () => { const f = p.locator('form [data-field-row=total] input').first(); await f.focus(); await f.press('Control+a'); await f.press('Delete'); await f.pressSequentially(value); await f.press('Tab'); note(`amount now ${await f.inputValue()}`); await p.locator('[data-run-test]').click(); await p.waitForSelector('[data-test-result]', { timeout: 15000 }); await p.waitForTimeout(900) })
    note(`${name}: ${await p.locator('[data-test-summary]').innerText().catch(() => 'none')} // ${await p.locator('[data-test-change]').innerText().catch(() => 'no change')}`)
    await shot(p, `test-${name}`)
  }
  await amount('8000', 'small'); await amount('75000', 'large')
  await tryto('walk', async () => { for (let i = 0; i < 3; i++) { await p.locator('[data-try=approve]').first().click(); await p.waitForTimeout(250) } }); await shot(p, 'test-walk')
  await tryto('later', async () => { await p.getByRole('button', { name: 'Start again' }).click(); await p.getByRole('combobox', { name: 'Clock of the test' }).click(); await p.getByRole('option', { name: '5 days later' }).click(); await p.waitForTimeout(1500) })
  await tryto('tall', async () => { await p.setViewportSize({ width: 1440, height: 1800 }); await p.waitForTimeout(400); await shot(p, 'test-later-tall'); await p.setViewportSize(DESK.viewport) })
  await tryto('as', async () => { await p.getByRole('tab', { name: 'Form' }).or(p.getByRole('button', { name: 'Form', exact: true })).first().click(); await p.getByRole('combobox', { name: 'Show the form as' }).click(); await p.waitForTimeout(300); await shot(p, 'preview-as'); await p.getByRole('option', { name: /Catherine/ }).first().click(); await p.waitForTimeout(400) }); await shot(p, 'preview-committee')
  // Publish.
  await tryto('publish', () => p.locator('[data-publish]').click()); await p.waitForTimeout(1800); await shot(p, 'publish')
  await tryto('go', () => p.locator('dialog button[type=submit]').last().click()); await p.waitForTimeout(3500); await shot(p, 'published')
  await go(p, `${F}/edit/versions`); await shot(p, 'versions-after')
  await tryto('two', async () => { for (const i of [0, 1]) await p.locator('[data-row] input[type=checkbox]').nth(i).check({ force: true }); await shot(p, 'versions-selected'); await p.locator('[data-compare]').click(); await p.waitForTimeout(1500) }); await shot(p, 'compare')
  await tryto('source', async () => { await p.getByRole('radio', { name: 'Source' }).click(); await p.waitForTimeout(900) }); await shot(p, 'compare-source')
  await tryto('restore', async () => { await p.locator('[data-restore]').click(); await p.waitForTimeout(400); await shot(p, 'restore-ask'); await p.getByRole('button', { name: 'Restore as draft' }).click(); await p.waitForTimeout(2000) }); await shot(p, 'restored')
  await tryto('undo', async () => { await p.locator('[data-undo]').first().click(); await p.waitForTimeout(1500) }); await shot(p, 'restore-undone')
})
await step('request', async () => {
  const p = await open(DESK, monica); await go(p, '/requests/new/purchase-requisition'); await p.waitForTimeout(800)
  await purchase(p); await text(p, 'vendor_email', 'orders@meridian-test.example'); await lines(p, [['Mass spectrometer with autosampler', 1, 75000]]); await number(p, 'total', 75000)
  await p.getByRole('radio', { name: 'Department operating budget' }).click(); await text(p, 'cost_center', 'CC-20417'); await text(p, 'business_purpose', 'The core facility replaces an instrument that is past its service life.')
  await p.getByRole('radio', { name: 'University contract' }).click()
  await p.waitForURL(/drafts/, { timeout: 15000 }).catch(() => note('no draft address')); await p.waitForTimeout(3000)
  await p.locator('[data-field-row=quotations] input[type=file]').setInputFiles({ name: 'price-sheet.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') }); await p.waitForTimeout(3000); note(`file ${await p.locator('[data-field-row=quotations]').innerText()}`); await p.locator('[data-field-row=quotations]').scrollIntoViewIfNeeded(); await shot(p, 'request-file')
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(1500); await shot(p, 'request-review'); await p.locator('[data-submit]').click(); await p.waitForTimeout(3000); note(`submitted ${p.url()}`)
  await shot(p, 'request-new-route'); const id = p.url().split('/').pop().split('?')[0]
  const v = await api(p, `/api/v1/instances/${id}`); note(`route ${JSON.stringify((v.tracker ?? []).map((t) => [t.key, t.state]))}`)
})
await browser.close(); init.kill(); note('done'); process.exit(0)
