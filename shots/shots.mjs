import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { chromium, webkit, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const site = '/tmp/preview-site'
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' }
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
createServer(async (q, r) => {
  const p = new URL(q.url, 'http://x').pathname
  const h = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }
  if (p === '/') { r.writeHead(200, { ...h, 'content-type': 'text/html' }); return r.end('<!doctype html><meta http-equiv="refresh" content="0; url=./demo/"><title>CoForms</title>') }
  const f = p.replace(/^\/demo\//, '/')
  try { const b = await readFile(join(site, f.endsWith('/') ? `${f}index.html` : f)); r.writeHead(200, { ...h, 'content-type': T[extname(f)] ?? (f.endsWith('/') ? 'text/html' : 'application/octet-stream') }); r.end(b) } catch { r.writeHead(404, h); r.end('no') }
}).listen(8099)
const lines = []; const say = (x) => { lines.push(x); writeFileSync(`${OUT}/phone.txt`, lines.join('\n')) }
const phone = async (name, type, device) => {
  const b = await type.launch(); const c = await b.newContext({ ...devices[device] }); const p = await c.newPage(); const bad = []
  p.on('console', (m) => m.type() === 'error' && bad.push(m.text().slice(0, 200))); p.on('pageerror', (e) => bad.push(String(e).slice(0, 200)))
  try {
    await p.goto('http://127.0.0.1:8099/'); await p.waitForURL('**/demo/')
    const f = p.frameLocator('iframe').last()
    await f.locator('[data-row]').first().waitFor({ timeout: 60000 }); await p.waitForTimeout(6000)
    await f.locator('[data-row]').first().click(); await f.getByRole('button', { name: 'Approve', exact: true }).waitFor({ timeout: 15000 })
    await p.screenshot({ path: `${OUT}/${name}-1-request.png` })
    await p.locator('button[aria-label^="View as"], button:has-text("Diane Kaplan")').first().click()
    await p.locator('[data-view-as="james.caldwell@example.org"]').click(); await p.waitForTimeout(4000)
    await p.screenshot({ path: `${OUT}/${name}-2-james.png` })
    say(`${name}: refused=${await p.frameLocator('iframe').last().getByText('You do not have access').count()} rows=${await p.frameLocator('iframe').last().locator('[data-row]').count()} url=${p.url()} errors=${JSON.stringify(bad)}`)
  } catch (e) { say(`${name} FAILED ${String(e).slice(0, 400)} ${JSON.stringify(bad)}`); await p.screenshot({ path: `${OUT}/${name}-x.png` }).catch(() => {}) }
  await b.close()
}
const run = (name, cmd, args) => new Promise((ok) => {
  const t = Date.now(); let s = ''; const p = spawn(cmd, args); const add = (d) => { s += d }; p.stdout.on('data', add); p.stderr.on('data', add)
  const timer = setTimeout(() => p.kill('SIGKILL'), 300_000)
  p.on('close', (code) => { clearTimeout(timer); writeFileSync(`${OUT}/${name}.txt`, `${name} -> ${code} in ${Date.now() - t} ms\n${s.slice(-30_000)}`); ok() })
})
await Promise.all([phone('iphone-webkit', webkit, 'iPhone 15'), phone('pixel-chromium', chromium, 'Pixel 7'), run('prove', 'node', ['tools/preview/prove-page.mjs', site, '--out', `${OUT}/proof`])])
process.exit(0)
