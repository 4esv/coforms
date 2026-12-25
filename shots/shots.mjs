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
const again = async (name, type, device, who, wait, open) => {
  const b = await type.launch(); const c = await b.newContext({ ...devices[device] }); const p = await c.newPage(); const bad = []
  p.on('console', (m) => bad.push(m.type() + ' ' + m.text().slice(0, 160))); p.on('pageerror', (e) => bad.push(String(e).slice(0, 200)))
  const look = async (n) => { const f = p.frameLocator('iframe').last(); const rows = await f.locator('[data-row]').count().catch(() => -1)
    const main = await f.locator('main').first().isVisible().catch(() => 'x'); const text = (await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 90)
    const inner = (await f.locator('body').innerText({ timeout: 2000 }).catch(() => '-')).replace(/\s+/g, ' ').slice(0, 130)
    say(`${name} ${n}: rows=${rows} mainVisible=${main} iframes=${await p.locator('iframe').count()} person=${await p.locator('[data-person-menu]').getAttribute('aria-label', { timeout: 1000 }).catch(() => '-')} | ${text} | ${inner}`) }
  try {
    await p.goto('http://127.0.0.1:8099/demo/'); const f = p.frameLocator('iframe').last()
    await f.locator('[data-row]').first().waitFor({ timeout: 60000 })
    if (open) { await f.locator('[data-row]').first().click(); await f.getByRole('button', { name: 'Approve', exact: true }).waitFor({ timeout: 20000 }) }
    if (who) { await p.locator('[data-person-menu]').first().click(); await p.locator(`[data-view-as="${who}"]`).click() }
    await p.waitForTimeout(wait); await look('before'); const t = Date.now(); await p.goto('http://127.0.0.1:8099/demo/')
    const ok = await p.frameLocator('iframe').last().locator('[data-row]').first().waitFor({ timeout: 40000 }).then(() => true, () => false)
    say(`${name} REOPEN ${ok ? 'ok' : 'NOTHING'} after ${Date.now() - t} ms`); await look('after'); await p.screenshot({ path: `${OUT}/${name}.png` })
  } catch (e) { say(`${name} FAILED ${String(e).replace(/\s+/g, ' ').slice(0, 300)}`); await look('failed').catch(() => {}); await p.screenshot({ path: `${OUT}/${name}-x.png` }).catch(() => {}) }
  say(`${name} log ${JSON.stringify(bad.filter((x) => !/stylesheet/.test(x)).slice(0, 8))}`); await b.close()
}
const J = 'james.caldwell@example.org', M = 'monica.alvarez@example.org'
for (const [k, t, d] of [['wk', webkit, 'iPhone 15'], ['cr', chromium, 'Pixel 7']]) {
  await Promise.all([again(`${k}-james-2s`, t, d, J, 2200, true), again(`${k}-james-0s`, t, d, J, 0, true)])
  await Promise.all([again(`${k}-monica-2s`, t, d, M, 2200, true), again(`${k}-diane-2s`, t, d, undefined, 2200, false), again(`${k}-james-9s`, t, d, J, 9000, true)])
}
process.exit(0)
