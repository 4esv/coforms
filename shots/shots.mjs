import { spawn, spawnSync, execSync } from 'node:child_process'
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, devices } from 'playwright'
const OUT = '/tmp/shots'; mkdirSync(OUT, { recursive: true })
const log = []; const note = (m) => { log.push(m); console.log(m); writeFileSync(join(OUT, 'log.txt'), log.join('\n')) }
const b = spawnSync('pnpm', ['build:web'], { encoding: 'utf8' }); note(`build ${b.status} ${(b.stdout + b.stderr).slice(-300)}`)
const DB = 'postgres://coforms:coforms@127.0.0.1:5432/coforms', B = 'http://localhost:8090'
const env = { ...process.env, COFORMS_CONFIG: '/tmp/c.toml', COFORMS_IDENTITY_PROVIDER: 'demo', COFORMS_DATABASE_URL: DB, COFORMS_PUBLIC_URL: B, TZ: 'America/New_York' }
const cli = (...a) => spawn('node', ['cli/main.ts', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const run = (...a) => new Promise((ok) => { const p = cli(...a); let s = ''; p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); p.on('close', (c) => { note(`${a.join(' ')} -> ${c} ${s.slice(-200)}`); ok(s) }) })
const init = cli('init', '--config', '/tmp/c.toml', '--public-url', B, '--admin-email', 'admin@example.org', '--no-open')
init.stderr.on('data', (d) => note(`server: ${d}`.slice(0, 400)))
for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/healthz')).ok) break } catch {} await new Promise((r) => setTimeout(r, 500)) }
await run('seed', 'demo', '--profile', 'organization', '--config', '/tmp/c.toml')
const browser = await chromium.launch()
const phone = { ...devices['iPhone 14'] }; delete phone.defaultBrowserType
const DESK = { viewport: { width: 1440, height: 900 } }, LAP = { viewport: { width: 1280, height: 800 } }
async function open(opt, principal) {
  const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York', reducedMotion: 'reduce', ...opt })
  const r = await ctx.request.post(B + '/api/v1/auth/demo', { data: { principal }, headers: { origin: B } }); if (!r.ok()) note(`sign in ${principal} ${r.status()} ${await r.text()}`)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`PAGEERROR ${page.url()} ${e.message.slice(0, 400)}`))
  page.on('console', (m) => { if (m.type() === 'error') note(`console ${page.url()} ${m.text().slice(0, 300)}`) })
  page.setDefaultTimeout(8000)
  return page
}
let n = 0
async function shot(page, name) {
  const f = `${String(++n).padStart(2, '0')}-${name}.jpg`
  try {
    await page.waitForTimeout(350); await page.screenshot({ path: join(OUT, f), type: 'jpeg', quality: 80, scale: 'css' })
    appendFileSync(join(OUT, 'text.txt'), `\n##### ${f} ${page.url().replace(B, '')}\n${await page.evaluate(() => document.body.innerText)}\n`)
    const o = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (o[0] > o[1]) note(`OVERFLOW ${f} ${o}`)
  } catch (e) { note(`shot ${f} failed ${e.message.slice(0, 200)}`) }
}
async function step(name, f) { try { await f() } catch (e) { note(`STEP ${name} FAILED ${e.message.slice(0, 500)}`) } }
const go = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); await p.waitForTimeout(300) }
const api = async (p, path) => (await p.context().request.get(B + '/api/v1' + path)).json()
const looks = [['d', DESK], ['p', phone]]
for (const [k, opt] of looks) {
  await step('diane ' + k, async () => {
    const p = await open(opt, 'Diane Kaplan'); const rows = (await api(p, '/inbox/requests?tab=assigned&limit=200')).items
    const late = rows.find((r) => r.overdue), soon = rows.find((r) => !r.overdue && r.dueAt)
    await go(p, '/inbox'); await shot(p, k + '-inbox')
    await go(p, '/requests?view=assigned')
    if (soon) { await go(p, `/requests/${soon.number}`); await shot(p, k + '-turn-soon') }
    if (late) { await go(p, `/requests/${late.number}`); await shot(p, k + '-turn-late') }
    await go(p, '/notifications'); await shot(p, k + '-notifications')
    if (k === 'd') { await go(p, '/inbox'); await p.getByRole('button', { name: /notification/i }).first().click(); await shot(p, 'd-bell'); await p.keyboard.press('Escape') }
    const easy = rows.filter((r) => r !== late); 
    for (const r of easy.slice(k === 'd' ? 0 : 3, k === 'd' ? 3 : 6)) { await go(p, `/requests/${r.number}`); const a = p.locator('[data-decision] [data-outcome]').last(); if (await p.locator('[data-answers-wanted]').count()) continue; await a.click(); await p.waitForSelector('[data-decided]'); await shot(p, k + '-decided'); break }
  })
  await step('long ' + k, async () => {
    const p = await open(opt, 'Eric Halvorsen'); const rows = (await api(p, '/instances?limit=200')).items
    const long = [...rows].sort((a, b) => b.subject.length - a.subject.length)[0]; await go(p, `/requests/${long.number}`); await shot(p, k + '-longest-title')
    const done = rows.filter((r) => r.state === 'done'); const views = []
    for (const r of done.slice(0, 80)) { const v = await api(p, '/instances/' + r.id); views.push([r, v]) }
    const signed = views.find(([, v]) => v.signatures?.length); if (signed) { await go(p, `/requests/${signed[0].number}`); await p.locator('[data-signature-state]').first().scrollIntoViewIfNeeded().catch((e) => note('no signature shown ' + signed[0].number)); await shot(p, k + '-signed') }
    const skipped = views.find(([, v]) => v.tracker.some((s) => s.state === 'skipped')); if (skipped) { await go(p, `/requests/${skipped[0].number}${k === 'p' ? '?panel=overview' : ''}`); for (const one of await p.getByRole('button', { name: /^Show the .* not needed/ }).all()) await one.click().catch(() => {}); await shot(p, k + '-skipped') }
    for (const again of rows.filter((r) => r.revisions > 0).slice(0, 14)) { await go(p, `/requests/${again.number}`); const s = p.getByRole('button', { name: 'Show changes' }); if (!(await s.count())) continue; await shot(p, k + '-changed'); await s.click(); await shot(p, k + '-changed-open'); break }
    const nobody = rows.find((r) => r.unroutable); if (nobody) { await go(p, `/requests/${nobody.number}`); await shot(p, k + '-no-assignee') }
    const cost = views.find(([r]) => r.flowSlug === 'purchase-requisition'); if (cost) { await go(p, `/requests/${cost[0].number}`); await shot(p, k + '-purchase') }
  })
  await step('monica ' + k, async () => {
    const p = await open(opt, 'Monica Alvarez'); await go(p, '/forms'); note('forms for a requester: ' + p.url()); await shot(p, k + '-new-request')
    await go(p, '/requests/new/purchase-requisition'); await shot(p, k + '-new-purchase')
    await go(p, '/requests/new/travel-authorization'); await shot(p, k + '-new-travel')
    await go(p, '/inbox?tab=returned'); await shot(p, k + '-returned'); { const rows = (await api(p, '/inbox/requests?tab=assigned&limit=200')).items; const back = rows.find((r) => r.state === 'draft'); if (back) { await go(p, `/requests/${back.number}`); await shot(p, k + '-returned-page') } }
    await go(p, '/drafts'); await shot(p, k + '-monica-drafts'); await go(p, '/reports'); await shot(p, k + '-monica-reports')
  })
  await step('reports ' + k, async () => {
    const p = await open(opt, 'Eric Halvorsen'); const w = p.viewportSize()
    await go(p, '/reports'); await p.setViewportSize({ width: w.width, height: 2400 }); await shot(p, k + '-reports'); 
    await go(p, '/reports/travel-authorization'); await p.waitForTimeout(600); await shot(p, k + '-report-travel'); note('finding ' + await p.locator('[data-finding]').innerText())
    await go(p, '/reports/conflict-disclosure?period=30'); await shot(p, k + '-report-few'); await p.setViewportSize(w)
  })
}
await step('phone admin', async () => { const p = await open(phone, 'Eric Halvorsen'); for (const [u, name] of [['/forms', 'p-forms'], ['/people', 'p-people'], ['/access/check', 'p-check'], ['/audit', 'p-audit'], ['/forms/travel-authorization/edit/settings', 'p-settings']]) { await go(p, u); await shot(p, name) } })
await step('admin', async () => {
  const p = await open(DESK, 'Eric Halvorsen'); const users = await api(p, '/admin/users').catch(() => []); const james = (users.items ?? users).find?.((u) => u.displayName === 'James Caldwell')?.id
  for (const [u, name] of [['/forms', 'forms'], ['/forms/new', 'new-form'], ['/forms/travel-authorization/edit/fields', 'b-fields'], ['/forms/travel-authorization/edit/workflow', 'b-workflow'], ['/forms/purchase-requisition/edit/permissions', 'b-permissions'], ['/forms/travel-authorization/edit/settings', 'b-settings'], ['/forms/travel-authorization/versions', 'b-versions'], ['/forms/travel-authorization/edit/test', 'b-test'], ['/people', 'people'], [`/people/${james}`, 'person'], [`/people/${james}?tab=access`, 'person-access'], ['/groups', 'groups'], ['/access', 'access'], [`/access/check?person=${james}&form=purchase-requisition`, 'check-access'], ['/access/roles/builder', 'role'], ['/connections', 'connections'], ['/connections/accounting', 'connection'], ['/email', 'email'], ['/email/delivery', 'delivery'], ['/audit', 'audit'], ['/preferences', 'pref'], ['/preferences/notifications', 'pref-notes'], ['/preferences/appearance', 'pref-look'], ['/preferences/device', 'pref-device'], ['/drafts', 'drafts'], ['/requests', 'requests'], ['/requests?view=overdue', 'requests-overdue'], ['/requests?view=completed', 'requests-completed'], ['/requests?form=purchase-requisition&view=completed', 'requests-form']]) { await go(p, u); await shot(p, name) }
  await go(p, '/forms/travel-authorization/edit/workflow'); const boxes = p.locator('[data-step]'); if (await boxes.count() > 1) { await boxes.nth(1).click().catch((e) => note(e.message.slice(0, 150))); await shot(p, 'b-step') }
  await go(p, '/forms/travel-authorization/edit/fields'); await p.locator('[data-canvas-field], [data-field]').first().click().catch((e) => note(e.message.slice(0, 150))); await shot(p, 'b-field')
  await go(p, `/people/${james}`); await p.getByRole('button', { name: /^More/ }).last().click(); await shot(p, 'person-menu'); await p.getByText(/^Deactivate/).last().click(); await p.waitForTimeout(700); await shot(p, 'deactivate')
})
await browser.close(); init.kill(); note('done')
const suite = (name, cmd, args) => new Promise((ok) => { let s = ''; const p = spawn(cmd, args, { env: { ...process.env, COFORMS_TEST_DATABASE_URL: DB, COFORMS_TEST_EVIDENCE: `${OUT}/evidence`, COFORMS_SMOKE_OUT: '/tmp/smoke' } }); p.stdout.on('data', (d) => (s += d)); p.stderr.on('data', (d) => (s += d)); const t = setTimeout(() => p.kill('SIGKILL'), 420000); p.on('close', (c) => { clearTimeout(t); writeFileSync(`${OUT}/${name}.txt`, `${c}\n${s.replace(/\x1b\[[0-9;]*m/g, '').slice(-60000)}`); ok() }) })
const web = (n) => suite(n, 'pnpm', ['exec', 'vitest', 'run', '--project', 'integration', `integration/web-${n}.test.ts`])
await Promise.all([web('reports'), web('request'), web('inbox')]); await Promise.all([web('requests'), web('access'), suite('smoke', 'node', ['tools/ui/smoke.mjs'])]); await suite('stories', 'pnpm', ['exec', 'vitest', 'run', '--project', 'browser', 'web.test'])
process.exit(0)
