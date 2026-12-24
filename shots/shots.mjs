import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit, firefox } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DEMO_KEY: 'sesame', COFORMS_DATABASE_URL: 'postgres://coforms:coforms@127.0.0.1:5432/coforms', COFORMS_PUBLIC_URL: 'http://localhost:8090' }
const cli = (...a) => spawn('node', ['cli/main.ts', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const run = (...a) => new Promise((ok) => { const p = cli(...a); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', (c) => { note(`${a.join(' ')} -> ${c} ${s.slice(-200)}`); ok(s) }) })
const init = cli('init', '--config', '/tmp/c.toml', '--public-url', env.COFORMS_PUBLIC_URL, '--admin-email', 'admin@example.org', '--no-open')
init.stderr.on('data', (d) => note(`server: ${d}`.slice(0, 400)))
const B = 'http://localhost:8090'
for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
await run('seed', 'demo', '--profile', 'organization', '--config', '/tmp/c.toml')
const step = async (name, f) => { try { note(`${name}: ${await f()}`) } catch (e) { note(`${name}: FAILED ${e.message.slice(0, 400)}`) } }
for (const [name, type] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) await step(name, async () => {
  let browser; try { browser = await type.launch() } catch (e) { return `not installed` }
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } }); const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`${name} PAGEERROR ${page.url()} ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error') note(`${name} console ${page.url()} ${m.text().slice(0, 250)}`) })
  const pick = async (who) => { await page.getByRole('button', { name: new RegExp(who) }).first().click(); await page.waitForLoadState('networkidle').catch(() => {}) }
  await step(`${name} key link`, async () => { await page.goto(B + '/?key=sesame'); await page.waitForURL(/auth\/login/); return page.url() })
  await pick('Dilys Morgan')
  const list = await page.evaluate(async () => (await fetch('/api/v1/instances?starter=me')).json()); const it = list.items[0]
  const url = `/?flow=${it.flowSlug}&instance=${it.id}`
  await step(`${name} live`, async () => { await page.goto(B + url); await page.waitForSelector('[data-connection][data-mode="live"]', { timeout: 8000 }); return 'live' })
  await step(`${name} styles`, async () => page.evaluate(() => getComputedStyle(document.body).fontFamily.slice(0, 40)))
  await step(`${name} baseUrl ignored`, async () => { await page.goto(`${B}/?baseUrl=https://example.com`); await page.waitForLoadState('networkidle'); return (await page.textContent('body')).includes('Dilys') })
  // a draft in this tab, kept on the device
  await page.goto(B + '/?flow=travel-request'); await page.waitForLoadState('networkidle')
  const box = page.locator('form input[type=text], form textarea').first(); await box.fill('SECRET-OF-DILYS'); await box.blur(); await page.waitForTimeout(1500)
  await page.goto(B + url); await page.waitForTimeout(1500); await page.reload(); await page.waitForTimeout(1500)
  const cached = () => page.evaluate(async () => { const c = await caches.open('coforms-shell-v1'); return (await c.keys()).map((r) => new URL(r.url).pathname).filter((p) => p.startsWith('/api/')) })
  await step(`${name} kept for Dilys`, async () => JSON.stringify(await cached()))
  await step(`${name} offline Dilys`, async () => { await ctx.setOffline(true); await page.reload(); await page.waitForTimeout(1500); const t = await page.textContent('body'); await page.screenshot({ path: join(OUT, `${name}-offline.jpg`), type: 'jpeg', quality: 60 }); await ctx.setOffline(false); return t.slice(0, 120).replace(/\s+/g, ' ') })
  // the session ends without a sign-out, and another person signs in in this tab
  await page.goto(B + '/api/v1/auth/login'); await pick('Yusuf Karaca'); await page.waitForTimeout(1500)
  await step(`${name} kept after Yusuf came`, async () => JSON.stringify(await cached()))
  await step(`${name} Yusuf's start page`, async () => { await page.goto(B + '/?flow=travel-request'); await page.waitForTimeout(2000); const v = await page.evaluate(() => [...document.querySelectorAll('input,textarea')].map((x) => x.value).join('|')); return v.includes('SECRET') ? 'LEAK ' + v : 'clean' })
  await step(`${name} Dilys' submission offline as Yusuf`, async () => { await ctx.setOffline(true); await page.goto(B + url).catch(() => {}); await page.waitForTimeout(1500); const t = await page.textContent('body'); await ctx.setOffline(false); return (t.includes('Dilys') ? 'LEAK ' : '') + t.slice(0, 200).replace(/\s+/g, ' ') })
  await step(`${name} builder`, async () => { await page.goto(B + '/api/v1/auth/login'); await pick('CoForms Administrator'); await page.goto(B + '/?flow=travel-request&builder=1'); await page.waitForTimeout(2500); await page.screenshot({ path: join(OUT, `${name}-builder.jpg`), type: 'jpeg', quality: 60 }); return (await page.locator('[data-connection]').first().getAttribute('data-mode')) })
  await browser.close(); return 'done'
})
note('END'); process.exit(0)
