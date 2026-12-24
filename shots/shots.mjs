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
    await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, f), fullPage: full, type: 'jpeg', quality: 70 })
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 500)}`) } }

const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const DARK = { ...phone, colorScheme: 'dark' }
const list = async (p, q = '') => (await api(p, `/api/v1/instances?limit=100${q}`)).items ?? []
const idle = (p) => p.waitForLoadState('networkidle').catch(() => {})
const go = async (p, u) => { await p.goto(B + u); await idle(p); await p.waitForTimeout(400) }
const open = (p, r) => go(p, `/?flow=${r.flowSlug}&instance=${r.id}`)
const each = async (sizes, who, f) => { for (const [l, o] of sizes) await step(`${who} ${l}`, async () => { const p = await person(who, o); await idle(p); try { await f(p, l) } finally { await p.context().close() } }) }
const P = ['phone', phone], D = ['desk', DESK], K = ['dark', DARK]
const detail = async (p, r) => ({ r, v: await api(p, `/api/v1/instances/${r.id}`), c: (await api(p, `/api/v1/instances/${r.id}/comments`)).comments ?? [] })

const post = (p, ms) => p.route('**/operations*', async (r) => { await new Promise((ok) => setTimeout(ok, ms)); await r.continue() })
await each([P], 'Yusuf Karaca', async (p, l) => { await go(p, '/?flow=equipment-loan'); await p.locator('[data-submit]').click(); await p.waitForTimeout(900); await shot(p, 'phone-refused', false); note('errors ' + JSON.stringify(await p.locator('[data-error-for]').evaluateAll((e) => e.map((x) => x.dataset.errorFor + ' ' + x.textContent)))); await p.getByLabel('Telescope').check(); const d = p.locator('input[type=date]'); await d.nth(0).fill('2027-01-05'); await d.nth(1).fill('2027-01-06'); await p.locator('[name=purpose], [name=reason], textarea, input:not([type])').first().fill('Star party'); await p.getByLabel('In the museum').check(); await p.waitForTimeout(500); await p.locator('[data-submit]').click(); await p.waitForTimeout(2500); note('sent to ' + p.url() + ' ' + (await p.locator('.status').allTextContents()).join('/')); await shot(p, 'phone-sent') })
await each([P], 'Owen Trask', async (p, l) => {
  const rows = await list(p); let r
  for (const x of rows) { const d = await detail(p, x); if (d.v.status?.currentStep === 'manager' && d.v.status.holder === undefined && (x.assignees ?? []).some((a) => a.displayName === 'Owen Trask') && d.v.previousSteps.length) { r = x; break } }
  if (!r) return note(`nothing for owen ${l}`)
  await open(p, r); await shot(p, `${l}-approver-fold`, false); await post(p, 700)
  await p.locator('[data-claim]').first().click(); await p.waitForTimeout(60); await p.locator('[data-open="send-back"]').first().click({ timeout: 3000 }); await p.waitForTimeout(100); note(`race ${l}: dialog open at once ${await p.locator('dialog[open]').count()}`)
  await p.locator('[data-send-back-comment]').fill('Which van do you take?'); await p.waitForTimeout(1500); note(`race ${l}: dialog after the paint ${await p.locator('dialog[open]').count()}, comment button disabled ${await p.locator('[data-comment-send]').isDisabled()}`); await shot(p, `${l}-race`, false)
  await p.locator('[data-send-back]').click(); await p.waitForTimeout(2200); note(`race ${l}: dialog ${await p.locator('dialog[open]').count()} ${(await p.locator('.toast').allTextContents()).join('/')}`); await shot(p, `${l}-sent-back`, false)
  note(`starter ${r.starter.displayName} ${r.id}`)
  const s = await person(r.starter.displayName, o2(l)); await idle(s); await shot(s, `${l}-starter-home`, false); await open(s, r); await shot(s, `${l}-back-with-starter`); await s.context().close()
})
function o2(l) { return l === 'phone' ? phone : DESK }

await each([P], 'Dilys Morgan', async (p, l) => { await go(p, '/?flow=incident-report'); await shot(p, 'phone-incident-fold', false); await p.locator('[data-submit]').click(); await p.waitForTimeout(1200); await shot(p, 'phone-incident-refused', false); note('incident ' + JSON.stringify(await p.locator('[data-error-for]').evaluateAll((e) => e.map((x) => x.dataset.errorFor + ' ' + x.textContent))) + (await p.locator('.status').allTextContents()).join('/'))
  await p.locator('[name=kind]').first().check(); await p.waitForTimeout(500); for (const f of await p.locator('input[type=date]').all()) if (await f.isVisible()) await f.fill('2026-12-22'); for (const f of await p.locator('input[type=text]:not([disabled]), input:not([type]):not([disabled]), textarea').all()) if (await f.isVisible()) await f.fill('14:30'); await p.locator('[name=serious]').last().check(); for (const f of await p.locator('.step-form select').all()) if (await f.isVisible()) await f.selectOption({ index: 1 }).catch(() => {}); await p.waitForTimeout(500); await p.locator('[data-submit]').click(); await p.waitForTimeout(2500); note('incident sent to ' + p.url() + (await p.locator('.status').allTextContents()).join('/') + JSON.stringify(await p.locator('[data-error-for]').evaluateAll((e) => e.map((x) => x.dataset.errorFor + ' ' + x.textContent)))); await shot(p, 'phone-incident-sent', false) })
await each([P, K], 'Rosalind Pike', async (p, l) => { const rows = await list(p); let talk, group; for (const x of rows) { const d = await detail(p, x); if (d.c.some((c) => /three nights/.test(c.text))) talk = x; if (d.v.status?.currentStep === 'committee') group = x } await open(p, group); await shot(p, `${l}-group-fold`, false); if (l !== 'dark') await shot(p, `${l}-group`); await open(p, talk); await shot(p, `${l}-talk`); if (l === 'phone') { await open(p, group); await p.locator('[data-outcome="reject"]').first().click(); await p.waitForTimeout(400); await shot(p, 'phone-reject-needs-why', false); await p.locator('[data-decision-comment], [data-outcome-comment]').first().fill('Too dark for school groups.'); await p.locator('[data-outcome="reject"]').first().click(); await p.waitForTimeout(1500); await shot(p, 'phone-rejected-now', false) } })
await browser.close(); init.kill(); note('done'); process.exit(0)
