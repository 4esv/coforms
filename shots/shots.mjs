import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, readdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium, webkit } from 'playwright'
const site = '/tmp/site', out = '/tmp/shots/site'; mkdirSync(out, { recursive: true })
const lines = []; const say = (t) => { lines.push(t); console.log(t); writeFileSync(join(out, 'log.txt'), lines.join('\n')) }
const T = { '.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.wasm':'application/octet-stream','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.json':'application/json','.md':'text/markdown; charset=utf-8','.txt':'text/plain' }
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'"
const server = createServer((q, r) => {
  const path = decodeURIComponent(new URL(q.url, 'http://x').pathname)
  let f = join(site, path); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html')
  if (!existsSync(f)) { say('404 ' + path); return r.writeHead(404).end() }
  r.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream', 'content-security-policy': CSP }); r.end(readFileSync(f))
}).listen(4173)
const base = 'http://localhost:4173'
const pages = []; const walk = (d, p) => { for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) { if (p + e.name !== '/demo') walk(join(d, e.name), p + e.name + '/') } else if (e.name === 'index.html') pages.push(p) }
walk(site, '/')
const browser = await chromium.launch()
const watch = (page, name) => { page.on('pageerror', (e) => say(`EXCEPTION ${name} ${e.message.slice(0, 300)}`)); page.on('console', (m) => { if (m.type() === 'error' && !/^Applying inline style/.test(m.text())) say(`console ${name} ${m.text().slice(0, 300)}`) }) }
{ const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const page = await c.newPage(); watch(page, 'site')
  const moved = (p) => /http-equiv=.?refresh/i.test(readFileSync(join(site, p, 'index.html'), 'utf8'))
  for (const p of pages.filter((p) => !moved(p))) { const a = await page.goto(base + p, { waitUntil: 'load' }); if (!a.ok()) say(`BAD ${p} ${a.status()}`)
    const links = await page.$$eval('a[href]', (as) => as.map((a) => a.href)); for (const h of links) { const u = new URL(h); if (u.origin !== base && u.host !== 'coforms.aesv.io') continue; const f = join(site, decodeURIComponent(u.pathname)); if (!existsSync(f)) say(`DEAD ${p} to ${u.pathname}`) } }
  say(`${pages.filter((p) => !moved(p)).length} pages of the site opened, ${pages.filter(moved).length} forwards`)
  for (const [n, p] of [['front', '/'], ['limits', '/docs/limits/'], ['mcp', '/docs/mcp/'], ['away', '/docs/away/'], ['agents', '/docs/agents/']]) { await page.goto(base + p); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}/${n}.png` }) }
}
const people = { 'Diane Kaplan': ['/preferences/agents', '/preferences/away', '/preferences'], 'Gary Petersen': ['/requests/REQ-1306'] }
for (const [who, paths] of Object.entries(people)) for (const [i, path] of paths.entries()) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/New_York' }); const page = await c.newPage(); watch(page, 'demo')
  try {
    await page.goto(`${base}/demo/`); const f = page.frameLocator('iframe').first(); await f.locator('nav').first().waitFor({ timeout: 60000 })
    await page.getByRole('combobox', { name: /view as/i }).or(page.getByRole('button', { name: /view as/i })).first().click({ timeout: 8000 }); await page.keyboard.type(who.split(' ')[0]); await page.getByRole('option', { name: new RegExp(who) }).or(page.getByRole('menuitem', { name: new RegExp(who) })).first().click({ timeout: 8000 })
    await page.waitForTimeout(2500); await page.evaluate((h) => { location.hash = '#' + h }, path); await page.waitForTimeout(3500)
    say(`${who} ${path}: ${(await f.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(0, 500)}`)
  } catch (e) { say(`FAIL ${who} ${path} ${e.message.slice(0, 300)}`) }
  await page.screenshot({ path: `${out}/demo-${who.split(' ')[0]}-${i}.png` }); await c.close()
}
await browser.close(); server.close()
