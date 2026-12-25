import { mkdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, extname } from 'node:path'
import { chromium, webkit } from 'playwright'
const out = '/tmp/shots'; mkdirSync(out, { recursive: true })
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp', '.woff2': 'font/woff2', '.md': 'text/markdown', '.txt': 'text/plain', '.png': 'image/png' }
createServer((q, r) => {
  let p = join('/tmp/site', decodeURIComponent(new URL(q.url, 'http://x').pathname))
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
  if (!existsSync(p)) { r.writeHead(404); return r.end(readFileSync('/tmp/site/404.html')) }
  r.writeHead(200, { 'content-type': `${types[extname(p)] ?? 'application/octet-stream'}; charset=utf-8`, 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'" })
  r.end(readFileSync(p))
}).listen(4000)
const log = []
const SIZES = { desk: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, mid: { viewport: { width: 820, height: 1100 } }, small: { viewport: { width: 1366, height: 768 } }, edge: { viewport: { width: 980, height: 900 } } }
const SHOTS = JSON.parse(readFileSync('shots/list.json', 'utf8'))
const browsers = { chromium: await chromium.launch(), webkit: await webkit.launch() }
await Promise.all(SHOTS.map(async (s) => {
  const { name, path, size = 'desk', scheme = 'light', engine = 'chromium', full = true, still = false, steps = [], nojs = false } = s
  const c = await browsers[engine].newContext({ ...SIZES[size], javaScriptEnabled: !nojs, colorScheme: scheme, reducedMotion: still ? 'reduce' : 'no-preference' })
  const page = await c.newPage()
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(`${name}: ${m.text()}`) })
  page.on('pageerror', (e) => log.push(`${name}: ${e.message}`))
  try {
    await page.goto(`http://localhost:4000/${path}`, { waitUntil: 'networkidle' })
    for (const [act, sel, val] of steps) {
      if (act === 'click') await page.locator(sel).first().click()
      if (act === 'fill') await page.locator(sel).fill(val)
      if (act === 'check') await page.locator(sel).check({ force: true })
      if (act === 'select') await page.locator(sel).selectOption(val)
      if (act === 'key') await page.keyboard.press(sel)
      if (act === 'to') await page.locator(sel).first().scrollIntoViewIfNeeded()
      if (act === 'top') await page.evaluate((q) => document.querySelector(q).scrollIntoView(), sel)
      if (act === 'wait') { await page.waitForTimeout(Number(sel)); continue }
      if (act === 'first') await page.evaluate((q) => { const m = document.querySelector('main'); m.prepend(document.querySelector(q).closest('section')); scrollTo(0, 0) }, sel)
      if (act === 'set') await page.evaluate(([q, v]) => { const e = document.querySelector(q); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })) }, [sel, val])
      if (act === 'shot') { await page.screenshot({ path: `${out}/${name}-${val}.jpg`, type: 'jpeg', quality: 80 }); continue }
      await page.waitForTimeout(500)
    }
    if (full) for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += 700) { await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(60) }
    if (full) await page.evaluate(() => scrollTo(0, 0))
    await page.waitForTimeout(250)
    const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.body.scrollHeight])
    if (wide[0] > wide[1]) log.push(`${name}: wider than the screen ${wide}`)
    log.push(`${name}: ${wide}`)
    await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 78, fullPage: full })
  } catch (e) { log.push(`${name} FAILED ${e.message.split('\n')[0]}`) }
  await c.close()
}))
{
  const c = await browsers.chromium.newContext({ viewport: { width: 1200, height: 630 } })
  const page = await c.newPage()
  await page.route('**/social.html', (r) => r.fulfill({ contentType: 'text/html', body: readFileSync('shots/social.html', 'utf8') }))
  await page.goto('http://localhost:4000/social.html', { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: `${out}/social.png` })
}
writeFileSync(`${out}/log.txt`, log.join('\n'))
process.exit(0)
