import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }
const LOOSE = "default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:"
const STRICT = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'"
let served = []
const serve = (port, base, policy, wasmType) => createServer((q, r) => {
  const path = q.url.split('?')[0]; served.push(path)
  if (!path.startsWith(base)) return r.writeHead(404).end()
  const f = join('/tmp/preview-site', path === base ? 'index.html' : path.slice(base.length)); if (!existsSync(f)) return r.writeHead(404).end()
  r.writeHead(200, { 'content-type': wasmType && extname(f) === '.wasm' ? wasmType : types[extname(f)] ?? 'application/octet-stream', 'content-security-policy': policy, 'cache-control': 'no-store', 'access-control-allow-origin': '*' }); r.end(readFileSync(f)) }).listen(port)
serve(8091, '/', LOOSE); serve(8092, '/demo/', STRICT, 'text/plain')
try { note(execFileSync('node', ['tools/preview/build.mjs', '--pglite', '/tmp/pglite', '--base', '/demo/', '--out', '/tmp/site-base'], { encoding: 'utf8' }).split('\n').slice(-3).join(' ')) } catch (e) { note(`base build ${e.message}`) }
createServer((q, r) => { const path = q.url.split('?')[0]; if (!path.startsWith('/demo')) return r.writeHead(404).end(); const f = join('/tmp/site-base', path === '/demo' || path === '/demo/' ? 'index.html' : path.slice(6)); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { 'content-type': types[extname(f)] ?? 'text/plain', 'content-security-policy': STRICT.replace("base-uri 'none'", "base-uri 'self'") }); r.end(readFileSync(f)) }).listen(8094)
const outer = (sandbox) => `<!doctype html><body style="margin:0"><iframe sandbox="${sandbox}" src="http://localhost:8091/" style="border:0;width:100vw;height:100vh"></iframe>`
createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(outer(q.url === '/opaque' ? 'allow-scripts' : 'allow-scripts allow-same-origin')) }).listen(8093)
const browser = await chromium.launch()
const phone = { ...devices['iPhone 14'] }; delete phone.defaultBrowserType
const DESK = { viewport: { width: 1360, height: 860 } }
let n = 0
async function shot(page, name) { const f = `${String(++n).padStart(2, '0')}-${name}.jpg`; try { await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, f), type: 'jpeg', quality: 70 }) } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) } }
async function step(name, f) { try { await f(); note(`OK ${name}`) } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 700)}`) } }
async function open(opt, url = 'http://localhost:8091/', ctx) {
  const c = ctx ?? await browser.newContext(opt); const p = await c.newPage()
  p.on('pageerror', (e) => note(`PAGEERROR ${e.message}`)); p.on('console', (m) => { if (/error|warning/.test(m.type())) note(`console ${m.text().slice(0, 300)}`) })
  p.gotoed = Date.now(); await p.goto(url); return p
}
const home = async (p, side = 'left') => { await p.frameLocator(`[data-device=${side}] iframe`).locator('h1').first().waitFor({ timeout: 40000 }) }
const kept = (p, text) => p.locator('.state-kept', { hasText: text }).waitFor({ timeout: 15000 })
await step('leave quickly', async () => { const c = await browser.newContext(phone); const p = await open(phone, undefined, c); await home(p); await kept(p, 'Saved'); await p.locator('[data-try=overview]').click(); await home(p); await p.waitForTimeout(700); await p.close(); const q = await open(phone, undefined, c); await home(q); await q.waitForTimeout(800); note(`after a closed tab: ${await q.frameLocator('[data-device=left] iframe').locator('h1').first().textContent()}`)
  await q.locator('.state').click(); await q.getByRole('button', { name: 'Move on one day' }).click(); await q.waitForTimeout(4000); note(`next day: ${await q.locator('.state-day').textContent()}, ${await q.locator('.notice').textContent().catch(() => 'no notice')}, unread ${await q.locator('.count-new').textContent()}`); await kept(q, 'Saved'); await shot(q, 'phone-next-day'); await q.reload(); await home(q); note(`after a reload: ${await q.locator('.state-day').textContent()}`); await q.getByRole('button', { name: /^Mail/ }).click(); await shot(q, 'phone-day-mail') })
await browser.close(); note('done'); process.exit(0)
