import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const b = spawnSync('pnpm', ['build:web'], { encoding: 'utf8' }); note(`build ${b.status} ${(b.stdout + b.stderr).slice(-700)}`)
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
const DESK = { viewport: { width: 1440, height: 900 } }, LAP = { viewport: { width: 1280, height: 800 } }
async function open(opt, principal) {
  const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York', serviceWorkers: 'block', acceptDownloads: true, ...opt }); const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`PAGEERROR ${page.url()} ${e.message.slice(0, 400)}`))
  page.on('console', (m) => { if (m.type() === 'error') note(`console ${page.url()} ${m.text().slice(0, 300)}`) })
  await page.goto(B + '/classic/?forms=1'); await page.waitForTimeout(500)
  if (principal === undefined) await page.locator('button').first().click().catch((e) => note(e.message))
  else {
    const r = await page.request.post(B + '/api/v1/auth/demo', { data: { principal }, headers: { origin: B, 'sec-fetch-site': 'same-origin' } }); if (!r.ok()) note(`sign in ${principal} ${r.status()} ${await r.text()}`)
  }
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.goto(B + '/requests'); await page.waitForLoadState('networkidle').catch(() => {})
  return page
}
let n = 0
async function shot(page, name) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  try {
    await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, f), type: 'jpeg', quality: 82 })
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 600)}`) } }
const api = (page, path) => page.evaluate(async (p) => (await fetch(p)).json(), path)
const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(400) }
const STUB_CLIENT = "\nexport async function listConnectors(): Promise<any> {\n  const url = `${configured().baseUrl}/api/v1/connectors`\n  const response = await fetch(url, {\n    method: 'GET',\n    headers: headers(),\n  })\n  if (!response.ok) throw await refusal(response)\n  return (await response.json()) as any\n}\n\nexport async function readInstanceCalls(instanceId: string): Promise<any> {\n  const url = `${configured().baseUrl}/api/v1/instances/${instanceId}/calls`\n  const response = await fetch(url, {\n    method: 'GET',\n    headers: headers(),\n  })\n  if (!response.ok) throw await refusal(response)\n  return (await response.json()) as any\n}\n\nexport async function retryInstanceCall(instanceId: string, callId: string): Promise<any> {\n  const url = `${configured().baseUrl}/api/v1/instances/${instanceId}/calls/${callId}/retry`\n  const response = await fetch(url, {\n    method: 'POST',\n    headers: headers(),\n  })\n  if (!response.ok) throw await refusal(response)\n  return (await response.json()) as any\n}\n\nexport async function tryConnector(\n  connectorTryRequest: any,\n  connector: string,\n  operation: string\n): Promise<any> {\n  const url = `${configured().baseUrl}/api/v1/connectors/${connector}/operations/${operation}/try`\n  const response = await fetch(url, {\n    method: 'POST',\n    headers: { ...headers(), 'content-type': 'application/json' },\n    body: JSON.stringify(connectorTryRequest),\n  })\n  if (!response.ok) throw await refusal(response)\n  return (await response.json()) as any\n}\n\nexport async function listMail(status?: string, template?: string, flow?: string, request?: string, q?: string, from?: string, to?: string, before?: number, limit?: number): Promise<any> {\n  const query = new URLSearchParams()\n  for (const [k, v] of Object.entries({ status, template, flow, request, q, from, to, before, limit })) if (v !== undefined) query.set(k, String(v))\n  const response = await fetch(`${configured().baseUrl}/api/v1/admin/mail?${query}`, { headers: headers() })\n  if (!response.ok) throw await refusal(response)\n  return response.json()\n}\nexport async function resendMailById(mailId: string): Promise<any> {\n  const response = await fetch(`${configured().baseUrl}/api/v1/admin/mail/${mailId}/resend`, { method: 'POST', headers: headers() })\n  if (!response.ok) throw await refusal(response)\n  return response.json()\n}\n"

const scout = await open(DESK)
const people = (await api(scout, '/api/v1/session')).people ?? []
const who = (name) => people.find((p) => p.displayName === name)?.id
const eric = who('Eric Halvorsen'), monica = who('Monica Alvarez'), angela = who('Angela Whitfield'), root = who('CoForms Administrator')
note(`${people.length} people; eric ${eric} monica ${monica} root ${root}`)
const oops = (what) => (e) => note(`${what}: ${e.message.slice(0, 260)}`)
const save = async (p, what, press) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), press()]); const f = join(OUT, d.suggestedFilename()); await d.saveAs(f); note(`DOWNLOAD ${what}: ${d.suggestedFilename()} ${readFileSync(f, 'utf8').length} chars`); return f }
const rowsOf = async (p) => note(`rows ${await p.locator('[data-row]').count()} visible ${await p.evaluate(() => [...document.querySelectorAll('[data-row]')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight - 44 }).length)} height ${await p.evaluate(() => document.querySelector('tr[data-row]')?.getBoundingClientRect().height)}`)

await step('forms owner', async () => {
  const p = await open(DESK, eric)
  // Something of a form that is not published yet, and an open menu.
  const csrf = (await api(p, '/api/v1/session')).csrfToken
  const d = await api(p, '/api/v1/flows/contract-review/draft')
  d.definition.steps[1].deadlineMinutes = 2880; d.definition.steps[0].sections[0].fields[0].label = 'Title of the contract'
  const r = await p.request.put(B + '/api/v1/flows/contract-review/draft', { data: { version: d.version, definition: d.definition }, headers: { origin: B, 'sec-fetch-site': 'same-origin', 'x-csrf-token': csrf } }); note(`draft ${r.status()} ${(await r.text()).slice(0, 160)}`)
  await go(p, '/forms'); await p.waitForTimeout(1500); await shot(p, 'forms-owner'); await p.setViewportSize({ width: 1024, height: 768 }); await p.waitForTimeout(500); await shot(p, 'forms-1024'); await p.setViewportSize({ width: 1440, height: 900 })
  await go(p, '/forms?sort=overdue'); await p.waitForTimeout(800); await shot(p, 'forms-sorted')
  await go(p, '/forms?status=changed'); await p.waitForTimeout(800); await shot(p, 'forms-changed')
  await go(p, '/forms?q=zzzz'); await shot(p, 'forms-noresult')
  await go(p, '/forms'); await p.locator('tr[data-row=purchase-requisition]').hover(); await p.getByRole('button', { name: 'Actions for Purchase requisition' }).click(); await shot(p, 'forms-menu')
  await p.getByRole('menuitem', { name: 'Duplicate' }).click(); await p.waitForTimeout(400); await shot(p, 'forms-duplicate')
  await p.getByRole('button', { name: 'Create copy' }).click(); await p.waitForTimeout(2500); note(`after duplicate ${p.url()}`); await shot(p, 'forms-after-duplicate')
})
await step('audit', async () => {
  const p = await open(DESK, eric)
  await go(p, '/audit'); await p.waitForTimeout(900); await rowsOf(p); await shot(p, 'audit')
  // Who changed the routing of a form: forms, published, the last 90 days.
  await p.locator('[data-filter=area]').first().click(); await p.getByRole('option', { name: 'Forms', exact: true }).click(); await p.waitForTimeout(700)
  await p.locator('[data-filter=period]').first().click(); await p.waitForTimeout(500); await shot(p, 'audit-period')
  await p.getByRole('option', { name: 'Last 90 days' }).click().catch(oops('preset')); await p.waitForTimeout(900); await shot(p, 'audit-forms-90')
  await p.locator('tr[data-row]').filter({ hasText: 'Travel authorization' }).first().locator('[data-open-entry]').click(); await p.waitForTimeout(900); note(`entry ${p.url()}`); await shot(p, 'audit-entry')
  await p.getByText('Raw event').click(); await p.waitForTimeout(900); await p.locator('[data-entry] pre').scrollIntoViewIfNeeded().catch(oops('raw')); await shot(p, 'audit-raw')
  await p.getByRole('button', { name: 'All events of Travel authorization' }).click(); await p.waitForTimeout(900); await shot(p, 'audit-one-form'); const file = await save(p, 'audit csv', () => p.locator('[data-export-audit]').click()); note(readFileSync(file, 'utf8').slice(0, 700))
  await go(p, '/audit?area=people&event=config.grant.changed%401'); await p.waitForTimeout(1200); await shot(p, 'audit-access'); await p.locator('[data-open-entry]').first().click(); await p.waitForTimeout(500); await shot(p, 'audit-access-entry')
  await go(p, '/audit'); for (let i = 0; i < 6; i += 1) { await p.evaluate(() => { const t = document.querySelector('.astryx-table-scroll-wrapper'); t.scrollTop = t.scrollHeight }); await p.waitForTimeout(900) } await rowsOf(p); await shot(p, 'audit-older')
  await p.setViewportSize({ width: 1280, height: 800 }); await go(p, '/audit?area=people&event=config.grant.changed%401&person=' + eric + '&period=2026-06-01..2026-06-30'); await p.waitForTimeout(900); await shot(p, 'audit-1280'); await p.setViewportSize({ width: 1440, height: 900 }); await go(p, '/audit?q=zzzz'); await p.waitForTimeout(600); await shot(p, 'audit-noresult')
  await go(p, '/audit?open=99999999'); await p.waitForTimeout(900); await shot(p, 'audit-missing')
})
await step('email', async () => { const p = await open(DESK, eric); await go(p, '/email'); await p.waitForTimeout(600); await shot(p, 'email-templates'); await p.locator('[data-template=send-escalation]').click(); await p.waitForTimeout(300); await p.getByText('Phone', { exact: true }).click().catch(oops('phone width')); await p.waitForTimeout(400); await shot(p, 'email-phone-width'); await p.getByText('Plain text', { exact: true }).click(); await shot(p, 'email-text') })
await step('one form owner', async () => { const p = await open(DESK, angela); await go(p, '/forms'); await p.waitForTimeout(1500); await shot(p, 'forms-one-owner'); await p.getByRole('tab', { name: 'All forms' }).or(p.getByRole('button', { name: 'All forms' })).first().click().catch(oops('all forms')); await p.waitForTimeout(1200); await shot(p, 'forms-one-owner-all') })
for (const [label, opt] of [['dark', { ...DESK, colorScheme: 'dark' }], ['phone', phone]]) await step(label, async () => {
  const p = await open(opt, eric)
  await go(p, '/forms'); await p.waitForTimeout(1500); await shot(p, `${label}-forms`)
  await go(p, '/forms/new?from=levels'); await p.waitForTimeout(400); await shot(p, `${label}-new`)
  if (label === 'phone') { await p.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.scrollHeight > e.clientHeight + 300 && getComputedStyle(e).overflowY === 'auto') e.scrollTop = 900 }); await shot(p, 'phone-new-steps') }
  await go(p, '/audit'); await p.waitForTimeout(900); await shot(p, `${label}-audit`)
  const e = (await api(p, '/api/v1/admin/audit?kind=forms&limit=1')).items[0]
  await go(p, '/audit?area=forms&object=travel-authorization&event=config.definition.published%401'); await p.waitForTimeout(700); await p.locator(label === 'phone' ? 'li a[href*="open="]' : '[data-open-entry]').first().click(); await p.waitForTimeout(900); await shot(p, `${label}-audit-entry`)
  if (label === 'phone') { await go(p, '/audit'); await p.getByRole('button', { name: /Filters/ }).click(); await p.waitForTimeout(500); await shot(p, 'phone-audit-filters') }
  await go(p, '/email'); await p.waitForTimeout(600); await shot(p, `${label}-email`)
  const m = await open(opt, monica); await go(m, '/forms'); await m.waitForTimeout(1500); await shot(m, `${label}-catalog`)
})
// Connections and delivery: their API is on other branches, so the client gets its functions here and the answers are stubs.
appendFileSync('interface/client/client.ts', STUB_CLIENT); const b2 = spawnSync('pnpm', ['build:web'], { encoding: 'utf8' }); note(`stub build ${b2.status} ${(b2.stdout + b2.stderr).slice(-300)}`)
const H = 3600e3, now = Date.now(), ids = ((await api(scout, '/api/v1/instances?limit=6&flow=purchase-requisition')).items ?? [])
const http = (url, secret, operations, purpose) => ({ kind: 'http', url, secret, purpose, operations })
const con = (name, d, ready, calls) => ({ name, kind: d.kind, purpose: d.purpose, operations: d.operations.map((o) => ({ name: o.name, access: o.access ?? 'write', parameters: o.params ?? [] })), definition: d, secretReady: ready, calls })
const c = (operation, h, outcome, i) => ({ operation, at: now - h * H, outcome, ...(i === undefined ? {} : { instanceId: ids[i].id, flow: ids[i].flowSlug }) })
let list = [
  con('finance-system', http('https://finance.example.edu/api/v2', 'finance-system', [{ name: 'cost-centers', access: 'read', method: 'GET', path: '/cost-centers', params: ['department', 'user'] }, { name: 'budget', access: 'read', method: 'GET', path: '/budgets', params: ['cost_center', 'fiscal_year'] }, { name: 'post-encumbrance', access: 'write', method: 'POST', path: '/encumbrances', params: ['amount', 'cost_center', 'requisition'], timeoutMs: 5000 }], 'Cost centers and budgets, and an encumbrance for each approved purchase'), true, [c('post-encumbrance', 1.2, 'http 503', 0), c('post-encumbrance', 2.1, 'http 503', 1), c('post-encumbrance', 5.4, 'timeout', 2), c('cost-centers', 7, 'sent'), c('post-encumbrance', 9, 'sent', 3), c('cost-centers', 11, 'sent'), c('budget', 28, 'sent')]),
  con('procurement-channel', http('https://hooks.example.com', 'procurement-channel', [{ name: 'message', access: 'write', method: 'POST', path: '/', params: ['text'] }], 'Tells the procurement channel when a requisition is approved'), true, [c('message', 0.4, 'sent', 4), c('message', 3, 'sent', 5), c('message', 50, 'sent', 3), c('message', 52, 'timeout', 3)]),
  con('identity-directory', http('https://directory.example.edu/scim', 'identity-directory', [{ name: 'accounts', access: 'read', method: 'GET', path: '/Users', params: ['filter'] }], 'Accounts and entitlements for system access requests'), false, []),
  con('records', { kind: 'sql', dialect: 'postgres', secret: 'records', purpose: 'Courses and sections from the student record system', operations: [{ name: 'sections', access: 'read', query: 'select code, title from sections where term = :term order by code' }] }, true, [c('sections', 30, 'sent'), c('sections', 60, 'sent')]),
  con('archive-webhook', http('https://archive.example.edu/hooks/coforms', 'archive-webhook', [{ name: 'notify', access: 'write', method: 'POST', path: '/' }], 'Files each completed contract review'), true, []),
]
const T = ['send-assignment', 'send-reminder', 'send-ended', 'send-sent-back', 'send-escalation']
let mails = Array.from({ length: 60 }, (_, i) => { const st = i === 7 || i === 19 || i === 33 ? 'failed' : i < 2 ? 'queued' : 'sent'; const q = people[(i * 7) % people.length]; const r = ids[i % ids.length]; return { id: `m${i}`, status: st, template: T[i % 5], to: { id: q.id, displayName: q.displayName, email: `${q.displayName.toLowerCase().replace(/ /g, '.')}@example.edu` }, request: { id: r.id, number: r.number, flowSlug: r.flowSlug, flowTitle: r.flowTitle }, createdAt: now - i * 1.7 * H, ...(st === 'sent' ? { sentAt: now - i * 1.7 * H + 4000 } : {}), attempts: st === 'failed' ? 5 : st === 'queued' ? 0 : 1, ...(st === 'failed' ? { lastError: ['550 5.1.1 The mailbox does not exist', '421 4.7.0 The server is busy, try again later', '550 5.1.1 The mailbox does not exist'][i % 3] } : {}), canResend: st === 'failed' } })
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
async function stubbed(opt, options = {}) {
  const p = await open(opt, root)
  const real = await api(p, '/api/v1/session'); const grants = [...real.grants, { principal: root, resource: 'org', scopes: ['org.connectors'] }]
  if (options.demo !== true) await p.route('**/api/v1/session', (r) => json(r, { ...real, demo: false, people: undefined, grants }))
  await p.route('**/api/v1/connectors', (r) => json(r, options.empty ? [] : list))
  await p.route('**/api/v1/flows/purchase-requisition', async (r) => { const a = await r.fetch(); const f = await a.json(); f.definition.steps[3].calls = [{ operation: 'finance-system.post-encumbrance' }, { operation: 'procurement-channel.message' }]; await json(r, f) })
  await p.route('**/api/v1/connectors/*/operations/*/try', (r) => json(r, { outcome: 'sent', answer: [{ value: '4410-CIVIL', label: 'Civil Engineering', manager: 'D. Kaplan' }, { value: '4420-MECH', label: 'Mechanical Engineering', manager: 'R. Iyer' }] }))
  await p.route('**/api/v1/instances/*/calls', (r) => json(r, [{ id: 'k1', operation: 'finance-system.post-encumbrance', status: 'failed', attempts: 5, lastError: 'http 503', createdAt: now - 2 * H }]))
  await p.route('**/api/v1/instances/*/calls/*/retry', (r) => { list = list.map((one) => (one.name === 'finance-system' ? { ...one, calls: [{ ...one.calls[0], at: Date.now(), outcome: 'sent' }, ...one.calls] } : one)); note(`RETRY ${r.request().url().replace(B, '')}`); return json(r, { id: 'k1', status: 'pending', attempts: 0, operation: 'x', createdAt: now }) })
  await p.route('**/api/v1/operations', (r) => { const o = r.request().postDataJSON(); note(`OPERATION ${JSON.stringify(o.payload)}`); if (o.payload.change === 'configured') list = [...list.filter((x) => x.name !== o.payload.connector), con(o.payload.connector, o.payload.definition, false, [])]; return json(r, { ...o, seq: 1 }, 201) })
  await p.route('**/api/v1/admin/mail?*', (r) => { const u = new URL(r.request().url()).searchParams; const items = mails.filter((m) => (!u.get('status') || m.status === u.get('status')) && (!u.get('template') || m.template === u.get('template'))); return json(r, { items: options.nomail ? [] : items, counts: { queued: 2, sent: 55, failed: mails.filter((m) => m.status === 'failed').length, suppressed: 0 } }) })
  await p.route('**/api/v1/admin/mail/*/resend', (r) => { const id = r.request().url().split('/').at(-2); note(`RESEND ${id}`); mails = mails.map((m) => (m.id === id ? { ...m, status: 'queued', attempts: 0, lastError: undefined, canResend: false } : m)); return json(r, {}) })
  return p
}
await step('connections', async () => {
  const p = await stubbed(DESK)
  await go(p, '/connections'); await p.waitForTimeout(1200); await shot(p, 'connections'); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(500); await shot(p, 'connections-1280'); await p.setViewportSize({ width: 1440, height: 900 })
  await p.getByRole('link', { name: 'Finance system' }).first().click(); await p.waitForTimeout(900); await shot(p, 'connection-failing')
  await p.getByRole('button', { name: /Show 3 failed/ }).click(); await p.waitForTimeout(900); await shot(p, 'connection-calls')
  await p.locator('[data-send-again]').first().click(); await p.waitForTimeout(1200); await shot(p, 'connection-sent-again')
  await go(p, '/connections/finance-system?tab=operations'); await p.getByRole('button', { name: 'Test Cost centers' }).click(); await p.waitForTimeout(400); await p.getByLabel('Department').fill('Engineering'); await p.getByRole('button', { name: 'Run test' }).click(); await p.waitForTimeout(900); await shot(p, 'connection-test')
  await go(p, '/connections/identity-directory'); await shot(p, 'connection-secret')
  await go(p, '/connections/records?tab=operations'); await shot(p, 'connection-sql')
  await go(p, '/connections'); await p.getByRole('button', { name: 'New connection' }).click(); await p.waitForTimeout(400); await shot(p, 'connections-new-menu'); await p.getByRole('menuitem', { name: /Chat message/ }).click(); await p.waitForTimeout(600)
  await p.getByLabel(/Address of the chat/).fill('https://hooks.example.com/services/T00/B00/very-secret'); await p.waitForTimeout(300); await shot(p, 'connection-new-chat')
  await p.getByLabel(/^Name/).first().fill('Legal channel'); await p.getByRole('button', { name: 'Add connection' }).click(); await p.waitForTimeout(1200); await shot(p, 'connection-added')
  await go(p, '/connections/new?type=http'); await p.getByRole('button', { name: 'Add connection' }).click(); await p.waitForTimeout(400); await shot(p, 'connection-new-missing')
  await go(p, '/connections/finance-system?edit=1'); await p.waitForTimeout(500); await p.setViewportSize({ width: 1440, height: 1300 }); await shot(p, 'connection-edit')
  const q = await stubbed(DESK, { demo: true }); await go(q, '/connections'); await q.waitForTimeout(700); await shot(q, 'connections-demo')
  const n = await stubbed(DESK, { empty: true }); await go(n, '/connections'); await n.waitForTimeout(500); await shot(n, 'connections-empty')
})
await step('delivery', async () => { const p = await stubbed(DESK); await go(p, '/email'); await p.waitForTimeout(900); await shot(p, 'delivery'); for (const i of [0, 1]) await p.locator('[data-row] input[type=checkbox]').nth(i).check({ force: true }); await shot(p, 'delivery-selected'); await p.locator('[data-send-again]').click(); await p.waitForTimeout(1200); await shot(p, 'delivery-sent-again') })
for (const [label, opt] of [['dark', { ...DESK, colorScheme: 'dark' }], ['phone', phone]]) await step(`${label} stubbed`, async () => { const p = await stubbed(opt); await go(p, '/connections'); await p.waitForTimeout(900); await shot(p, `${label}-connections`); await go(p, '/connections/finance-system?tab=calls'); await p.waitForTimeout(700); await shot(p, `${label}-connection-calls`); await go(p, '/connections/new?type=http'); await p.waitForTimeout(400); await shot(p, `${label}-connection-new`); await go(p, '/email'); await p.waitForTimeout(800); await shot(p, `${label}-delivery`) })
await browser.close(); init.kill(); note('done'); process.exit(0)
