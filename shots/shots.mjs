import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
registerHooks({ resolve(s, c, n) { if (s.endsWith('.js') && s.startsWith('.')) { const u = new URL(s.replace(/\.js$/, '.ts'), c.parentURL); if (existsSync(fileURLToPath(u))) return n(u.href, c) } return n(s, c) } })
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const { templateCatalog, renderMail } = await import(new URL('../server/mail.ts', import.meta.url).href)
const site = { publicUrl: 'https://forms.example.edu', organization: 'Harrowfield State University', timeZone: 'America/New_York' }
const mails = Object.fromEntries(templateCatalog(site).map((t) => [t.effect, t.preview]))
mails.long = renderMail({ id: 'x', effect: 'send-assignment', recipient: 'a@b.c', instanceId: 'i', payload: { step: 'x' }, eventType: 'task.reassigned@1', facts: { number: 'REQ-1323', subject: 'Confocal microscope service contract with a subject that is as long as subjects can be, which is one hundred and forty characters, so it wraps', form: 'Requisition of laboratory equipment and of the services that belong to it', starter: 'Christopher Bartholomew Featherstonehaugh-Cholmondeley', actor: 'Zoë Ångström-Nguyễn Thị Phương', step: 'Review by the research compliance office', dueAt: Date.UTC(2027, 0, 2, 22), outcomes: ['approve', 'approve_with_conditions', 'reject', 'send_back'], answers: [['Total including tax and freight', '$210,900.00'], ['Department', 'Information Security']], reason: 'See https://example.org/a/very/long/address/without/a/space/in/it?and=many&more=parameters0123456789\n\nالمبلغ أعلى من الميزانية. 確認お願いします。' } }, { ...site, now: Date.UTC(2026, 11, 24, 15) })
const server = createServer((q, r) => { const u = new URL(q.url, 'http://x'); const m = mails[u.pathname.slice(1)]; r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(m === undefined ? 'no' : u.searchParams.has('bare') ? m.html.replace(/<style>[\s\S]*?<\/style>/, '') : m.html) }).listen(8099)
const browser = await chromium.launch()
const log = []
for (const [name, opt] of [['desk', { viewport: { width: 820, height: 640 } }], ['desk-dark', { viewport: { width: 820, height: 640 }, colorScheme: 'dark' }], ['phone', { viewport: { width: 390, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['phone-dark', { viewport: { width: 390, height: 700 }, deviceScaleFactor: 2, isMobile: true, colorScheme: 'dark' }], ['bare', { viewport: { width: 390, height: 700 }, deviceScaleFactor: 2, isMobile: true }]]) {
  const page = await (await browser.newContext(opt)).newPage()
  for (const key of Object.keys(mails)) {
    await page.goto(`http://localhost:8099/${key}${name === 'bare' ? '?bare' : ''}`)
    const [w, i] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (w > i) log.push(`OVERFLOW ${name} ${key} ${w} ${i}`)
    await page.screenshot({ path: `${OUT}/${name}-${key}.jpg`, type: 'jpeg', quality: 80, fullPage: true })
  }
}
for (const [k, m] of Object.entries(mails)) log.push(`${k}: ${m.subject}`)
writeFileSync(`${OUT}/log.txt`, log.join('\n')); await browser.close(); server.close()
