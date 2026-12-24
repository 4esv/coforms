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
  page.on('response', async (r) => { if (r.status() >= 400 && r.status() !== 401) note(`HTTP ${r.status()} ${r.request().method()} ${r.url().slice(21, 160)} ${(await r.text().catch(() => '')).slice(0, 160)}`) }); page.on('pageerror', (e) => note(`PAGEERROR ${name} ${page.url()} ${e.message}`))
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

const clip = (l) => l // names
const wait = (p, ms = 500) => p.waitForTimeout(ms)
const FIELDS = [['text', 'What is it for?'], ['date', 'First day'], ['money', 'Cost'], ['select', 'Which hall'], ['long-text', 'Anything else'], ['yes-no', 'Is it urgent?']]
async function press(p, sel, touch) { const l = p.locator(sel).first(); await l.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {}); if (touch) { await l.evaluate((e) => e.scrollIntoView({ block: 'center' })); await wait(p, 150); await l.tap({ timeout: 8000 }) } else await l.click({ timeout: 8000 }) }
async function closeSheet(p) { const c = p.locator('[data-close-panel]'); if (await c.isVisible().catch(() => false)) await c.click() }
async function cmd(p, sel, key) { const l = p.locator(sel).first(); if (await l.isVisible().catch(() => false)) return l.click(); await p.locator('[data-more-open]').click(); await p.locator(`[data-menu-item="${key}"]`).click() }
async function touchDrag(p, from, to) {
  const c = await p.context().newCDPSession(p)
  const a = await p.locator(from).first().boundingBox(), b = await p.locator(to).first().boundingBox()
  const x = a.x + a.width / 2, y0 = a.y + a.height / 2, y1 = b.y + 4
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] })
  for (let i = 1; i <= 12; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 12 }] }); await wait(p, 25) }
  await shot(p, 'dragging-touch', false)
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
async function mouseDrag(p, from, to) {
  const a = await p.locator(from).first().boundingBox(), b = await p.locator(to).first().boundingBox()
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await p.mouse.down()
  for (let i = 1; i <= 10; i++) { await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + ((b.y + 4 - a.y - a.height / 2) * i) / 10); await wait(p, 20) }
  await shot(p, 'dragging-mouse', false); await p.mouse.up()
}
const order = (p) => p.locator('[data-field-index] [data-field-label]').evaluateAll((l) => l.map((e) => e.value))
async function build(label, opt, touch, title) {
  const p = await person('Dilys Morgan', opt)
  await p.goto(B + '/?forms=1'); await wait(p)
  await step(`${label} new`, async () => { await p.goto(B + '/?new=1'); await wait(p); await shot(p, `${label}-new`); await p.fill('#flow-title', title); await press(p, '[data-shape="request"]', touch); await shot(p, `${label}-new-filled`); await press(p, 'form.create-flow button[type=submit]', touch); await p.waitForSelector('[data-builder]', { timeout: 15000 }) })
  if (!(await p.locator('[data-builder]').count())) { await shot(p, `${label}-create-failed`); throw new Error('no builder: ' + await p.locator('[data-create-status]').textContent()) }
  await wait(p, 1500); await shot(p, `${label}-builder-first`, false); note(`${label} url ${p.url()}`)
  await step(`${label} palette`, async () => { await press(p, '[data-add-field]', touch); await shot(p, `${label}-palette`, false); await press(p, '[data-add-field]', touch) })
  for (const [control, words] of FIELDS) await step(`${label} add ${control}`, async () => {
    await press(p, '[data-add-field]', touch); await press(p, `[data-add-control="${control}"]`, touch)
    await wait(p, 200); const focused = await p.evaluate(() => document.activeElement?.dataset?.field ?? document.activeElement?.tagName); note(`${label} after add ${control}, focus: ${focused}`)
    await p.keyboard.type(words, { delay: 10 }); await p.keyboard.press('Enter'); await wait(p, 200)
  })
  note(`${label} order ${JSON.stringify(await order(p))}`); await shot(p, `${label}-fields`)
  await step(`${label} required`, async () => {
    const f = p.locator('[data-field-index]').nth(3); await f.evaluate((e) => e.scrollIntoView({ block: 'center' })); await f.locator('.b-answer').click({ force: true, position: { x: 20, y: 10 } }); await wait(p, 300); await shot(p, `${label}-field-selected`, false)
    const q = f.locator('[data-toggle-required]'); if (await q.count()) await q.click(); else { if (touch) await press(p, '[data-open-field]', touch); await p.locator('[data-field-required]').check() }
    await shot(p, `${label}-required`, false); await closeSheet(p)
  })
  await step(`${label} options`, async () => { const f = p.locator('[data-field-index]', { has: p.locator('.b-blank svg') }).first(); await f.evaluate((e) => e.scrollIntoView({ block: 'center' })); await wait(p, 300); await f.locator('.b-answer').click({ force: true, position: { x: 20, y: 10 } }); await wait(p, 300); if (touch) await press(p, '[data-open-field]', touch); const o = p.locator('[data-field-options]'); await o.fill('North hall\nEast hall\nBasement'); await shot(p, `${label}-options`, false); await closeSheet(p) })
  await step(`${label} drag`, async () => {
    await p.evaluate(() => scrollTo(0, 300)); await wait(p, 300); const before = await order(p)
    const g = '[data-field-index="4"] [data-grip]'; await p.locator(g).evaluate((e) => e.scrollIntoView({ block: 'end' })); await p.evaluate(() => scrollBy(0, 160)); await wait(p, 300)
    if (touch) await touchDrag(p, g, '[data-field-index="2"]'); else await mouseDrag(p, g, '[data-field-index="2"]')
    await wait(p, 400); note(`${label} drag ${JSON.stringify(before)} -> ${JSON.stringify(await order(p))}`)
  })
  await step(`${label} step`, async () => {
    await p.evaluate(() => scrollTo(0, 0)); await press(p, '[data-add-step]', touch); await wait(p, 700); await shot(p, `${label}-step-added`, false)
    if (touch && !(await p.locator('[data-step-key]').isVisible())) await press(p, '[data-open-step]', touch)
    await p.fill('[data-step-key]', 'Committee'); await p.keyboard.press('Enter'); await wait(p, 300)
    const opts = await p.locator('[data-add-target] option').allTextContents(); note(`${label} targets: ${opts.join(' | ').slice(0, 400)}`)
    const v = await p.locator('[data-add-target] optgroup[label="Teams"] option').first().getAttribute('value'); await p.selectOption('[data-add-target]', v); await wait(p, 300)
    for (const who of ['Rosalind Pike', 'Hana Watabe']) await p.selectOption('[data-add-target]', { label: who }).catch((e) => note(`target ${e.message.slice(0, 120)}`))
    await p.selectOption('[data-completion]', 'all'); await shot(p, `${label}-step-settings`, false)
    await p.locator('[data-add-skip]').click(); await wait(p, 300); await p.locator('[data-skip-when]').scrollIntoViewIfNeeded(); await shot(p, `${label}-skip`, false)
    const lefts = await p.locator('[data-condition-left] option').allTextContents(); note(`${label} lefts ${lefts}`)
    await p.selectOption('[data-condition-left]', { label: 'Cost' }); await p.selectOption('[data-condition-op]', '<='); await p.fill('[data-condition-right]', '100'); await wait(p, 300); await p.locator('[data-require-read]').scrollIntoViewIfNeeded(); await shot(p, `${label}-skip-set`, false); await p.locator('[data-require-read]').click(); note(`unsure after: ${await p.locator('[data-skip-unsure]').count()}`); await closeSheet(p)
  })
  await step(`${label} approver`, async () => { await press(p, '[data-select-step="1"]', touch); await wait(p, 300); if (touch && !(await p.locator('[data-step-key]').isVisible())) await press(p, '[data-open-step]', touch); await p.locator('[data-remove-target]').first().click(); await p.selectOption('[data-add-target]', { label: 'Marcus Adeyemi' }); note(`${label} ways ${await p.locator('[data-way="reject"] option').allTextContents()} = ${await p.locator('[data-way="reject"]').inputValue()}`); await p.locator('[data-outcome-list]').scrollIntoViewIfNeeded(); await shot(p, `${label}-approver`, false); await closeSheet(p); await shot(p, `${label}-whole`) })
  await step(`${label} dry`, async () => { if (touch) { await p.locator('[data-more-open]').click(); await shot(p, `${label}-menu`, false); await p.locator('[data-more-open]').click() } await cmd(p, '[data-dry-run]', 'dry-run'); await wait(p, 500); await shot(p, `${label}-dry-open`, false); const f = p.locator('[data-dry-field]'); note(`${label} dry fields ${await f.count()}`); await p.locator('[data-dry-go]').click(); await wait(p, 1200); note(`dry: ${await p.locator('[data-dry-status]').textContent()} ${(await p.locator('[data-dry-result]').textContent().catch(() => '')).slice(0, 500)}`); await p.locator('[data-dry-result]').scrollIntoViewIfNeeded(); await shot(p, `${label}-dry-result`, false); await p.evaluate(() => scrollTo(0, 0)); const c = p.locator('[data-dry-close]'); if (await c.count()) await c.click(); else await p.locator('[data-dry-run]').first().click() })
  await step(`${label} preview`, async () => { if (await p.locator('[data-dry-close]').count()) await p.locator('[data-dry-close]').click(); await cmd(p, '[data-preview]', 'preview'); await wait(p, 400); await press(p, '[data-select-step="0"]', touch); await shot(p, `${label}-preview`, touch); await p.selectOption('[data-preview-person]', { label: 'Hana Watabe' }); await press(p, '[data-select-step="1"]', touch); await wait(p, 300); await shot(p, `${label}-preview-hana`, touch); await press(p, '[data-select-step="2"]', touch); await wait(p, 300); await shot(p, `${label}-preview-hana-committee`, false); await p.locator('[data-preview-close]').click() })
  if (!touch) await step('desk keys', async () => { await press(p, '[data-select-step="0"]'); await p.locator('[data-field-index="1"] .b-answer').click({ force: true, position: { x: 200, y: 10 } }); await p.keyboard.press('d'); await wait(p, 300); note(`dup ${JSON.stringify(await order(p))}`); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Alt+ArrowUp'); await wait(p, 200); note(`moved ${JSON.stringify(await order(p))}`); await shot(p, 'desk-keys-dup', false); await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); await wait(p, 300); note(`undone ${JSON.stringify(await order(p))}`); await p.keyboard.press('?'); await wait(p, 300); await shot(p, 'desk-keys', false); await p.keyboard.press('Escape'); await press(p, '[data-copy-step]'); await wait(p, 400); await shot(p, 'desk-copy-step', false); await p.keyboard.press('Control+z'); await wait(p, 300) })
  await step(`${label} publish`, async () => { await p.locator('[data-publish]').first().click(); await p.locator('.dialog').waitFor({ timeout: 8000 }); const st = p.locator('[data-publish-starter]'); if (await st.count()) { note(`starters ${await st.locator('option').allTextContents()}`); await st.selectOption({ label: 'All Staff (group)' }).catch((e) => note(e.message.slice(0, 100))) } await shot(p, `${label}-publish`, false); await p.locator('.dialog .btn-primary').click(); await wait(p, 2000); await shot(p, `${label}-published`, false); note(`${label} said ${await p.locator('[data-builder-status]').textContent()} / ${await p.locator('[data-published]').textContent()}`) })
  return { p, slug: new URL(p.url()).searchParams.get('flow') }
}
let made = {}
await step('phone', async () => { made.phone = await build('phone', phone, true, 'Hall booking') })
await step('desk', async () => { made.desk = await build('desk', DESK, false, 'Hall hire') })
await step('run it', async () => {
  const slug = (made.phone ?? made.desk).slug; const o = await person('Yusuf Karaca', phone)
  await o.goto(`${B}/?flow=${slug}`); await wait(o, 1200); await shot(o, 'run-start')
  await step('fill', async () => { for (const i of await o.locator('main input:visible, main textarea:visible, main select:visible').all()) { const t = await i.evaluate((e) => [e.tagName, e.type]); if (t[0] === 'SELECT') await i.selectOption({ index: 1 }).catch(() => {}); else if (t[1] === 'date') await i.fill('2027-02-03'); else if (['number'].includes(t[1])) await i.fill('250'); else if (['text', 'textarea'].includes(t[1])) await i.fill('250').catch(() => {}); else if (t[1] === 'radio') await i.check().catch(() => {}) } await o.getByRole('button', { name: /^Send to/ }).first().click(); await wait(o, 3000); await shot(o, 'run-sent') })
  const id = new URL(o.url()).searchParams.get('instance'); note(`instance ${id} ${o.url()}`)
  for (const who of ['Marcus Adeyemi', 'Rosalind Pike']) await step(`answer ${who}`, async () => {
    const m = await person(who, phone); const l = await api(m, '/api/v1/instances?limit=100'); const r = (l.items ?? []).find((e) => e.flowSlug === slug); note(`${who} sees ${JSON.stringify(r ?? null).slice(0, 300)}`)
    await m.goto(`${B}/?flow=${slug}&instance=${r.id}`); await wait(m, 1500); const c = m.locator('[data-claim]').first(); if (await c.count()) { await c.click(); await wait(m, 1200) } await shot(m, `run-${who.split(' ')[0]}`)
    const a = m.locator('[data-outcome="approve"]').first(); await a.click(); await wait(m, 700); const y = m.locator('dialog[open] .btn-primary'); if (await y.count()) await y.click(); await wait(m, 2000); await shot(m, `run-${who.split(' ')[0]}-after`)
  })
})
await step('two people', async () => {
  const slug = made.desk.slug
  const a = made.desk.p
  // The administrator lets Marcus build.
  const id = await a.evaluate(async () => (await (await fetch('/api/v1/admin/users')).json()).find((u) => u.displayName === 'Marcus Adeyemi').id)
  await a.goto(`${B}/?flow=${slug}&builder=1`); await a.locator('[data-share-principal]').waitFor(); await a.fill('[data-share-principal]', id); await a.selectOption('[data-share-preset]', 'builder'); await a.locator('[data-share-add]').scrollIntoViewIfNeeded(); await shot(a, 'sharing', false); await a.click('[data-share-add]'); await wait(a, 1200); note(`share ${await a.locator('[data-sharing-status]').textContent()}`)
  const b = await person('Marcus Adeyemi', DESK); await b.goto(`${B}/?flow=${slug}&builder=1`); await wait(b, 2000); await a.goto(`${B}/?flow=${slug}&builder=1`); await wait(a, 2000)
  const fa = a.locator('[data-field-index="1"] [data-field-label]'), fb = b.locator('[data-field-index="2"] [data-field-label]')
  await fb.click(); await b.mouse.move(700, 600); await b.mouse.move(720, 620); await wait(b, 500); await shot(a, 'two-a-sees-b', false)
  await a.locator('[data-person]').first().click(); await wait(a, 700); await shot(a, 'two-follow', false); await b.locator('[data-select-step="1"]').click(); await wait(a, 1500); await shot(a, 'two-follow-moved', false); await b.locator('[data-select-step="0"]').click(); await wait(b, 300); await fb.click(); await a.locator('[data-select-step="0"]').click(); await wait(a, 500); await fa.click(); await a.keyboard.press('End'); await a.keyboard.type(' (short)', { delay: 30 }); await b.keyboard.press('End'); await b.keyboard.type(' or later', { delay: 30 }); await wait(a, 1500); note(`two: a ${JSON.stringify(await order(a))} b ${JSON.stringify(await order(b))}`); await shot(a, 'two-both-edited', false); await shot(b, 'two-b-view', false)
  await step('offline', async () => { await a.context().setOffline(true); await wait(a, 1500); const f = a.locator('[data-field-index="0"] [data-field-label]'); await f.click(); await f.fill('What do you want?'); await a.locator('[data-builder-title]').click(); await wait(a, 800); await shot(a, 'two-offline', false)
    const g = b.locator('[data-field-index="0"] [data-field-label]'); await g.fill('What should we book?'); await b.locator('[data-builder-title]').click(); await wait(b, 1500)
    await a.context().setOffline(false); await wait(a, 6000); await shot(a, 'two-back-conflict', false); note(`state ${await a.locator('[data-save-state]').textContent()}`)
    await a.locator('[data-take-theirs]').first().click(); await wait(a, 1500); await shot(a, 'two-resolved', false); note(`resolved a ${JSON.stringify(await order(a))} b ${JSON.stringify(await order(b))}`) })
  const m = await person('Marcus Adeyemi', { ...phone, colorScheme: 'dark' }); await m.goto(`${B}/?flow=${slug}&builder=1`); await wait(m, 2000); await shot(m, 'phonedark-builder', false); await press(m, '[data-field-index="1"]', true); await shot(m, 'phonedark-field', false)
  const pp = await person('Dilys Morgan', phone); await pp.goto(`${B}/?flow=${slug}&builder=1`); await wait(pp, 2000); await shot(pp, 'phone-two', false); await pp.locator('[data-person]').first().click(); await wait(pp, 700); await shot(pp, 'phone-follow', false); await cmd(pp, '[data-preview]', 'preview'); await wait(pp, 500); await shot(pp, 'phone-two-preview', false)
  const d = await person('Marcus Adeyemi', { ...DESK, colorScheme: 'dark' }); await d.goto(`${B}/?flow=${slug}&builder=1`); await wait(d, 2000); await shot(d, 'deskdark-builder', false); await d.locator('[data-field-index="1"]').click(); await shot(d, 'deskdark-field', false)
})
await browser.close(); init.kill(); note('done'); process.exit(0)
