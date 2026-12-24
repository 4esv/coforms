import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_PUBLIC_URL: 'http://localhost:8090', TZ: 'America/New_York' }
const cli = (...a) => spawn('node', ['cli/main.ts', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const run = (...a) => new Promise((ok) => { const p = cli(...a); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', (c) => { note(`${a.join(' ')} -> ${c} ${s.slice(-200)}`); ok(s) }) })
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
  await page.goto(B + '/'); await page.getByText(name).first().click(); await page.waitForLoadState('networkidle').catch(() => {})
  return page
}
let n = 0
async function shot(page, name, full = true) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, f), fullPage: full, type: 'jpeg', quality: 72 })
  const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
}
async function step(name, f) { try { await f(); note(`ok ${name}`) } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 600)}`) } }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const rows = async (page, q) => (await api(page, `/api/v1/instances?${q}`)).items ?? []
const open = async (page, slug, id) => { await page.goto(`${B}/?flow=${slug}&instance=${id}`); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(500) }
/** Draw with real touch events through the DevTools protocol, in several strokes. */
async function touch(page, strokes) {
  const surface = page.locator('.signature-surface'); await surface.evaluate((e) => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(150)
  const box = await surface.boundingBox(); const cdp = await page.context().newCDPSession(page)
  const at = ([x, y]) => ({ x: box.x + (x / 600) * box.width, y: box.y + (y / 200) * box.height, id: 1 })
  for (const s of strokes) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(s[0])] })
    for (const p of s.slice(1)) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(p)] }); await page.waitForTimeout(8) }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
}
const ready = async (p) => { if (!(await p.locator('.signature-pad').count())) await p.locator('[data-claim]').click(); await p.waitForSelector('.signature-pad'); await p.waitForTimeout(1500) }
const wave = (x0, x1, y, a, k) => Array.from({ length: 60 }, (_, i) => [x0 + ((x1 - x0) * i) / 59 + 10 * Math.sin(i / 2), y + a * Math.sin(i / k) * (1 - i / 90)])
const NAME = [[[60, 40], [70, 90], [62, 150]], [[150, 40], [90, 95], [160, 155]], wave(180, 520, 120, 45, 2.2)]
// The director signs on the phone with a finger.
await step('phone draws', async () => {
  const p = await person('Ingrid Solheim', phone)
  const [w] = (await rows(p, 'flow=purchase-over-250&step=director'))
  await open(p, 'purchase-over-250', w.id)
  await ready(p)
  await p.locator('.signature-pad').evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot(p, 'phone-pad-empty', false)
  await touch(p, [NAME[0]]); const y0 = await p.evaluate(() => scrollY); await touch(p, NAME.slice(1))
  note(`scroll moved ${(await p.evaluate(() => scrollY)) - y0}; paths ${await p.locator('.signature-surface path').count()}`)
  await shot(p, 'phone-pad-drawn', false)
  const other = await person('Tomasz Zielinski', DESK); const mine = await rows(other, 'flow=purchase-over-250&step=director')
  note(`other sees ${mine.length}`); await other.context().close()
  await p.locator('[data-signature-undo]').click(); note(`after undo ${await p.locator('.signature-surface path').count()}`)
  await p.locator('[data-signature-clear]').click(); note(`after clear ${await p.locator('.signature-surface path').count()}`)
  await p.locator('[data-outcome="approve"]').click(); await p.waitForTimeout(900); await shot(p, 'phone-refused', false)
  await p.locator('textarea[name=director_note]').fill('Fit it before the first frost.')
  await touch(p, NAME)
  await p.locator('[data-outcome="approve"]').click(); await p.waitForSelector('[data-signature-state="valid"]', { timeout: 10000, state: 'attached' }); await p.waitForTimeout(800); await shot(p, 'after-send', false); await p.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true })
  await p.locator('[data-signature]').first().evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot(p, 'phone-signed', false)
  const v = await api(p, `/api/v1/instances/${w.id}`); note(JSON.stringify(v.signatures).slice(0, 500)); note(`points ${v.signatures[0].strokes.reduce((s, e) => s + e.length / 2, 0)}`)
  const reload = await p.reload(); note(`reload ${reload.status()}`); await p.waitForTimeout(800); await shot(p, 'phone-signed-full')
})
await step('changed', async () => {
  for (const [label, opt] of [['phone', phone], ['desk', DESK], ['dark', { ...phone, colorScheme: 'dark' }]]) {
    const p = await person('Kofi Mensah', opt)
    for (const w of await rows(p, 'flow=exhibit-proposal&step=safety')) {
      const v = await api(p, `/api/v1/instances/${w.id}`); if (!v.signatures) continue
      await open(p, 'exhibit-proposal', w.id)
      if (label === 'phone') await shot(p, 'phone-changed-before-claim')
      await ready(p)
      await p.locator('.signature-pad').first().evaluate((e) => e.scrollIntoView({ block: 'end' })); await shot(p, `${label}-changed`, false)
      if (label === 'desk') { await shot(p, 'desk-changed-full') }
      if (label === 'dark') {
        await touch(p, NAME); await shot(p, 'dark-drawn', false)
      }
    }
    await p.context().close()
  }
})
await step('desk types', async () => {
  const p = await person('Tomasz Zielinski', DESK)
  const [w] = await rows(p, 'flow=equipment-loan&step=return')
  await open(p, 'equipment-loan', w.id); await ready(p)
  await p.keyboard.press('Tab'); await p.locator('input.signature-name').focus(); await p.keyboard.type('Tomasz Zielinski')
  await p.locator('input[type=date]').fill('2026-12-22'); await p.getByLabel('Good').check()
  await p.locator('.signature-pad').scrollIntoViewIfNeeded(); await shot(p, 'desk-typed')
  await p.locator('[data-signature-mode="drawn"]').click(); const b = await p.locator('.signature-surface').boundingBox()
  await p.mouse.move(b.x + 40, b.y + 100); await p.mouse.down(); for (let i = 0; i < 50; i++) await p.mouse.move(b.x + 40 + i * 6, b.y + 80 + 40 * Math.sin(i / 3)); await p.mouse.up()
  note(`mouse paths ${await p.locator('.signature-surface path').count()}`); await shot(p, 'desk-mouse', false)
  await p.locator('[data-signature-mode="typed"]').click()
  await p.locator('[data-outcome="returned"]').click(); await p.waitForSelector('[data-signature-state="valid"]', { timeout: 10000, state: 'attached' }); await p.waitForTimeout(800); await shot(p, 'after-send', false); await p.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true }); await shot(p, 'desk-signed')
})
await step('builder', async () => {
  const p = await person('Rosalind Pike', DESK)
  await p.goto(`${B}/?flow=purchase-over-250&builder=1`); await p.waitForTimeout(2000)
  await p.locator('[data-select-step="3"]').click(); await p.waitForTimeout(700)
  await p.locator('[data-name="director_signature"]').first().click()
  await shot(p, 'desk-builder', false)
})
await browser.close(); init.kill(); note('done'); process.exit(0)
