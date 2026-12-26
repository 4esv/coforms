#!/usr/bin/env node
// Prove the browser edition in a real browser: the built folder, served as a careful
// host serves it, with a strict policy and in a sandboxed frame.
//
//   node tools/preview/prove-page.mjs <built folder> [--out <folder for the pictures>] [--only <part of a step>]
//     [--skip <part of a step>] [--browser chromium|webkit|firefox]
//
// People sign in, approve, submit, build and publish, read what was sent and
// open a PDF. Then the page loads again and everything is there. It fails on an
// exception, on a break of the policy and on a step that does not end as it
// should, and it measures how long the first screen takes.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, firefox, webkit } from 'playwright'

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'preview-proof' },
    only: { type: 'string', default: '' },
    skip: { type: 'string', default: '' },
    browser: { type: 'string', default: 'chromium' },
  },
})
const site = resolve(positionals[0] ?? 'preview-site')
const out = resolve(flags.out)
mkdirSync(out, { recursive: true })

const lines = []
const say = (text) => {
  lines.push(text)
  console.log(text)
  writeFileSync(join(out, 'log.txt'), lines.join('\n'))
}

/* ---- the hosts ---- */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
}
/** Nothing inline, nothing from another host, and no `eval`. */
const STRICT = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const listen = (answer) =>
  new Promise((ok) => {
    const server = createServer(answer).listen(0, '127.0.0.1', () =>
      ok(`http://localhost:${server.address().port}`)
    )
  })
let fetched = []
/** The folder below a path, for one that knows no query and no other file. */
const host = await listen((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  fetched.push(path)
  const name = path === '/demo/' ? 'index.html' : path.slice('/demo/'.length)
  const file = join(site, name)
  if (!path.startsWith('/demo/') || !existsSync(file) || !statSync(file).isFile()) {
    say(`404 ${path}`)
    return response.writeHead(404).end()
  }
  response.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    // WebKit reads 'self' as nothing in a frame without an origin.
    'content-security-policy': STRICT.replaceAll("'self'", `'self' ${host}`),
    // A frame without an origin of its own asks for every module and font across origins.
    'access-control-allow-origin': '*',
    'cache-control': 'public, max-age=600',
  })
  response.end(readFileSync(file))
})
const PAGE = `${host}/demo/`
/** A host that shows the page in a sandboxed frame, with or without an origin. */
const outer = await listen((request, response) => {
  const sandbox = request.url === '/opaque' ? 'allow-scripts' : 'allow-scripts allow-same-origin'
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end(
    `<!doctype html><style>body{margin:0}iframe{border:0;width:100vw;height:100vh;display:block}</style><iframe sandbox="${sandbox}" src="${PAGE}"></iframe>`
  )
})

/* ---- the browser ---- */

const browser = await { chromium, firefox, webkit }[flags.browser].launch()
// The time zone of the organization, so an email and a page name one time.
const DESK = { viewport: { width: 1440, height: 900 }, timezoneId: 'America/New_York' }
const PHONE = {
  timezoneId: 'America/New_York',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}
const problems = []
async function open(options, address = PAGE, context = undefined) {
  const at = context ?? (await browser.newContext({ locale: 'en-US', ...options }))
  const page = await at.newPage()
  page.on('pageerror', (error) => {
    problems.push(error.message)
    say(`EXCEPTION ${error.message.slice(0, 500)}`)
  })
  page.on('console', (message) => {
    const text = message.text()
    if (message.type() !== 'error' && !/violates|refused/i.test(text)) return
    // The library copies a sheet that closes, and Chromium names the style of the copy a break of the policy.
    if (/^Applying inline style/.test(text) && message.location().url.includes('/library-')) return
    // The date field of the library asks WebKit what it draws with a style that the policy refuses.
    if (flags.browser === 'webkit' && /^Refused to apply a stylesheet/.test(text)) return
    problems.push(text)
    const { url, lineNumber, columnNumber } = message.location()
    say(`console ${text.slice(0, 400)} at ${url}:${lineNumber}:${columnNumber}`)
  })
  await page.goto(address, { waitUntil: 'commit' })
  return page
}
/** The product on one side; the last frame is the one that shows. */
const product = (page, side = 'main') => page.frameLocator(`[data-pane=${side}] iframe[data-live]`)
const settled = async (page, side = 'main') => {
  await page
    .locator(`[data-pane=${side}] iframe[data-live]:not([data-waiting])`)
    .waitFor({ state: 'attached', timeout: 20_000 })
  await product(page, side).locator('h1').first().waitFor({ timeout: 20_000 })
  await page.waitForTimeout(500)
  const lost = product(page, side).getByText(/session has ended|sign in first/)
  assert.equal(await lost.count(), 0, 'the person is signed in')
}
const ready = async (page) => {
  await page.locator('#loading').waitFor({ state: 'hidden', timeout: 60_000 })
  await settled(page)
}
let count = 0
async function shot(page, name) {
  count += 1
  const file = `${String(count).padStart(2, '0')}-${name}.jpg`
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(out, file), type: 'jpeg', quality: 84 })
}
const failed = []
async function step(name, run) {
  if (!name.includes(flags.only) || (flags.skip !== '' && name.includes(flags.skip))) return
  const began = Date.now()
  try {
    await run()
    say(`ok    ${name}  ${Date.now() - began} ms`)
  } catch (error) {
    failed.push(name)
    say(`FAIL  ${name}  ${error.message.slice(0, 900)}`)
    for (const context of browser.contexts()) {
      for (const page of context.pages()) await shot(page, `failed-${name.replace(/\W+/g, '-')}`)
    }
  }
  for (const context of browser.contexts()) await context.close()
}
const who = (page) => page.locator('[data-person-menu]').first()
async function viewAs(page, email) {
  await who(page).click()
  await page.locator(`[data-view-as="${email}"]`).click()
  const name = email.replace(/@.*/, '').replace('.', ' ')
  await until(`${name} is the person`, async () =>
    (await who(page).textContent()).toLowerCase().includes(name)
  )
  await page.waitForTimeout(300)
  await settled(page)
}
async function task(page, name) {
  if (!(await page.locator('[data-task-panel]').isVisible())) {
    await page.locator('[data-tasks]').click()
  }
  await page.locator(`[data-task=${name}]`).click()
  await page.locator('[data-task-panel]').waitFor({ state: 'detached' })
  await settled(page)
}
/** The server runs, also when the first screen came from the record. */
const live = (page) => page.locator('[data-workspace-bar][data-live]').waitFor({ timeout: 60_000 })
/** What the first screen asked for and the record of the build does not hold. */
const waits = async (page) =>
  (
    await Promise.all(
      page.frames().map((frame) =>
        frame
          .evaluate(() =>
            performance
              .getEntriesByType('mark')
              .map(({ name }) => name)
              .filter((name) => name.startsWith('waits GET'))
          )
          .catch(() => [])
      )
    )
  ).flat()
/** Read the API as the person of the page. */
const ask = (page, path) =>
  page
    .frames()
    .findLast((frame) => frame.url().includes('app.html'))
    .evaluate(async (address) => (await fetch(`/api/v1${address}`)).json(), path)
const addressOf = (page) => page.evaluate(() => history.state?.main)
const until = async (what, check) => {
  for (const end = Date.now() + 15_000; Date.now() < end; ) {
    if (await check()) return
    await new Promise((again) => setTimeout(again, 100))
  }
  throw new Error(`did not happen: ${what}`)
}
const marks = (page) =>
  page.evaluate(() => {
    const at = (name) => Math.round(performance.getEntriesByName(name)[0]?.startTime ?? -1)
    return { downloaded: at('downloaded'), shown: at('shown'), live: at('live') }
  })
const saved = (page) =>
  until('the work is saved', () =>
    page.evaluate(
      () =>
        new Promise((ok) => {
          const request = indexedDB.open('coforms-preview')
          request.onsuccess = () => {
            const get = request.result.transaction('meta').objectStore('meta').get('record')
            get.onsuccess = () => {
              request.result.close()
              ok(get.result !== undefined)
            }
          }
          request.onerror = () => ok(false)
        })
    )
  )
/** Longer than the longest wait before a save (worker.ts). */
const rest = (page) => page.waitForTimeout(3_800)

const text = (at, key, value) =>
  at.locator(`[data-field-row=${key}] input, [data-field-row=${key}] textarea`).first().fill(value)

/* ---- the steps ---- */

await step('start', async () => {
  for (const turn of [1, 2, 3]) {
    fetched = []
    const page = await open(DESK)
    await ready(page)
    assert.match(await who(page).textContent(), /Diane Kaplan/)
    if (turn === 1) await shot(page, 'desk-start')
    assert.equal(await page.locator('[data-task-panel]').count(), 0)
    await live(page)
    const first = await marks(page)
    say(
      `start ${turn}: first screen ${first.shown} ms, downloaded ${first.downloaded} ms, the server answers at ${first.live} ms, ${fetched.length} files`
    )
    if (turn === 1) {
      const missing = await waits(page)
      assert.deepEqual(missing, [], 'the record holds what the first screen asks for')
      await page.waitForTimeout(1_500)
      await shot(page, 'desk-live')
      await saved(page)
      await rest(page)
      await page.reload({ waitUntil: 'commit' })
      await ready(page)
      const again = await marks(page)
      say(`reload with saved data: first screen ${again.shown} ms`)
    }
    assert.ok(first.live - first.downloaded < 4_000, 'the server takes 4 s after the download')
    await page.context().close()
  }
})

await step('dark start', async () => {
  const page = await open({ ...DESK, colorScheme: 'dark' })
  await ready(page)
  await live(page)
  await shot(page, 'desk-dark-start')
})

await step('slow network', async () => {
  if (flags.browser !== 'chromium') return say('only Chromium has a slow network here')
  const context = await browser.newContext(PHONE)
  const page = await context.newPage()
  const devtools = await context.newCDPSession(page)
  await devtools.send('Network.enable')
  await devtools.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 80,
    downloadThroughput: 1_250_000,
    uploadThroughput: 500_000,
  })
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const began = Date.now()
  await page.goto(PAGE, { waitUntil: 'commit' })
  await page.locator('#loading .o-rows').waitFor()
  say(`10 Mbit/s and a slow phone: the outline shows after ${Date.now() - began} ms`)
  await page.waitForTimeout(600)
  await shot(page, 'phone-loading')
  await ready(page)
  await shot(page, 'phone-first-screen')
  // Somebody decides before the server runs: the decision waits for it and arrives.
  await product(page).getByText('24 student workstations').first().click()
  await product(page).locator('[data-outcome=approve]').first().click({ timeout: 30_000 })
  await shot(page, 'phone-early-decision')
  await live(page)
  await until('the early decision sends an email', async () =>
    /unread/.test((await page.locator('[data-outbox]').getAttribute('aria-label')) ?? '')
  )
  await page.waitForTimeout(1_000)
  await shot(page, 'phone-early-decided')
  const at = await marks(page)
  say(
    `10 Mbit/s and a slow phone: first screen ${at.shown} ms, downloaded ${at.downloaded} ms, the server answers at ${at.live} ms`
  )
})

/**
 * The path of the purchase of $62,592: the Vice President reviews only what is over $100,000,
 * and two offices review it side by side.
 */
async function saysThePath(main) {
  // The second list of the steps is for the paper.
  const executive = main.locator('[data-step=executive_approval]').first()
  assert.match(await executive.textContent(), /Not needed: only when Total is over \$100,000/)
  const line = main.locator('[data-status-line]')
  if (/Step/.test(await line.textContent())) assert.match(await line.textContent(), /Step 2 of 6: /)
}

await step('undo from the history', async () => {
  const page = await open(DESK)
  await ready(page)
  await task(page, 'approve')
  await live(page)
  const main = product(page)
  const inbox = main.locator('a[href="/inbox"]', { hasText: /^Inbox/ }).first()
  const waiting = async () => Number((await inbox.textContent()).replace(/\D/g, ''))
  const before = await waiting()
  await main.locator('[data-outcome=approve]').first().click()
  await main.locator('[data-decided]').waitFor()
  assert.equal(await waiting(), before - 1, 'the number follows in the same moment')
  await main.locator('[data-tab-value=activity]').first().click()
  await main.locator('[data-undo-action]').first().click()
  await main.locator('[data-undo-reason]').fill('The quotation is out of date')
  await main.getByRole('dialog').getByRole('button', { name: /^Undo/ }).click()
  await main
    .locator('[data-news]', { hasText: 'Your decision was undone. This is waiting on you again.' })
    .waitFor()
  assert.equal(await main.locator('[data-toast-id]').count(), 0, 'nothing covers the page')
  await until('the request is back', async () => (await waiting()) === before)
  await settled(page)
  await shot(page, 'desk-undone')
})

await step('approve', async () => {
  const page = await open(DESK)
  await ready(page)
  await task(page, 'approve')
  assert.match(await who(page).textContent(), /Diane Kaplan/)
  await shot(page, 'desk-approve')
  const main = product(page)
  await saysThePath(main)
  // One number of comments: the row of the list and the tab of the request.
  const [row] = (await ask(page, '/instances?q=24%20student%20workstations&limit=1')).items
  const tab = await main.locator('[data-tab-value=comments]').first().textContent()
  assert.equal(Number(tab.replace(/\D/g, '')), row.comments)
  await main
    .locator('[data-print-pdf]')
    .first()
    .click({ timeout: 3_000 })
    .catch(async () => {
      await main.locator('[data-more]').first().click()
      await main
        .getByRole('menuitem', { name: /print|PDF/i })
        .first()
        .click()
    })
  await page.locator('[data-pdf] canvas').first().waitFor({ timeout: 20_000 })
  await shot(page, 'desk-pdf')
  await page
    .locator('[data-pdf]')
    .screenshot({ path: join(out, 'pdf-whole.jpg'), type: 'jpeg', quality: 84 })
  await page.keyboard.press('Escape')
  await page.locator('[data-second]').click()
  await settled(page, 'second')
  await page.waitForTimeout(800)
  await shot(page, 'desk-two-people')
  await main.locator('[data-outcome=approve]').first().click()
  await main
    .locator('[data-decision] button[type=submit], dialog button[type=submit]')
    .last()
    .click({ timeout: 1_500 })
    .catch(() => {})
  await until('the approval sends an email', async () =>
    /unread/.test((await page.locator('[data-outbox]').getAttribute('aria-label')) ?? '')
  )
  await page.waitForTimeout(1_500)
  await shot(page, 'desk-approved-live')
  await page.locator('[data-second]').click()
  await page.locator('[data-outbox]').click()
  await page.locator('[data-letter]').waitFor()
  await shot(page, 'desk-outbox')
  await page.goBack()
  await page.locator('[data-letter]').waitFor({ state: 'detached' })
  await page.locator('[data-outbox]').click()
  await page.locator('[data-letter] a').first().click()
  await settled(page)
  await main.locator('[data-decision]').waitFor({ timeout: 10_000 })
  await shot(page, 'desk-from-email')
  // The first two pages of the history are the start and the request.
  const now = await addressOf(page)
  await page.goBack()
  await until('Back leaves the page', async () => (await addressOf(page)) !== now)
  await page.goForward()
  await until('Forward opens it again', async () => (await addressOf(page)) === now)
  await settled(page)
})

async function submit(options, at) {
  const page = await open(options)
  await ready(page)
  await task(page, 'submit')
  const main = product(page)
  await shot(page, `${at}-submit-start`)
  const pick = async (label, option) => {
    await main
      .getByRole('combobox', { name: label })
      .or(main.getByRole('button', { name: label }))
      .first()
      .click()
    await main.getByRole('option', { name: option }).first().click()
  }
  await text(main, 'title', 'Fatigue testing frame for the structures laboratory')
  await pick('Department', 'Civil Engineering')
  const date = main.locator('[data-field-row=needed_by] input').first()
  await date.fill('2027-02-15')
  await date.press('Enter')
  await date.press('Tab')
  await text(main, 'delivery_location', 'Structures laboratory, loading dock B')
  await text(main, 'vendor_name', 'Meridian Test Systems')
  await main.getByRole('radio', { name: 'Active vendor' }).click()
  await text(main, 'vendor_email', 'orders@meridian-test.example')
  for (const [column, value] of ['Benchtop fatigue testing frame', '1', '8450'].entries()) {
    const cell = main.locator(`[data-cell="0.${column}"] input`)
    await cell.fill(value)
    await cell.press('Tab')
  }
  const total = main.locator('[data-field-row=total] input').first()
  if (await total.isEditable().catch(() => false)) {
    await total.fill('8450')
    await total.press('Tab')
  }
  await main.getByRole('radio', { name: 'Department operating budget' }).click()
  await text(main, 'cost_center', '20-4110')
  await text(main, 'business_purpose', 'The present frame no longer holds its calibration.')
  await main.getByRole('radio', { name: 'Sole source' }).click()
  await text(main, 'sole_source_reason', 'The controller must work with the actuators we own.')
  await main.locator('[data-field-row=quotations] input[type=file]').setInputFiles({
    name: 'quotation-8841.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'),
  })
  await main.locator('[data-file]').first().waitFor()
  await page.waitForTimeout(1_500)
  await shot(page, `${at}-submit-filled`)
  await main.locator('[data-submit]').click()
  await page.waitForTimeout(1_500)
  if (/review/.test(await addressOf(page))) {
    await shot(page, `${at}-submit-review`)
    await main.locator('[data-submit]').click()
  }
  await until('the request opens', async () => /\/requests\/(?!new)/.test(await addressOf(page)))
  await settled(page)
  await product(page)
    .locator('[data-news]', { hasText: /^Submitted as REQ-\d+\. Now with Diane Kaplan, due / })
    .waitFor()
  await shot(page, `${at}-submitted`)
  // The next person has it.
  await viewAs(page, 'diane.kaplan@example.org')
  await until(
    'the approver sees the request',
    async () => (await product(page).getByText('Fatigue testing frame').count()) > 0
  )
  await shot(page, `${at}-submitted-inbox`)
}
await step('submit', () => submit(DESK, 'desk'))
await step('hand in on a phone', () => submit(PHONE, 'phone'))

/** The button of a review with missing answers says all of it on a small phone. */
await step('missing answers on a phone', async () => {
  for (const width of [390, 360]) {
    const page = await open({ ...PHONE, viewport: { width, height: 780 } })
    await ready(page)
    await task(page, 'submit')
    const main = product(page)
    await text(main, 'title', 'Sample trays for the soils laboratory')
    await main.locator('[data-field-row=title] input').first().press('Tab')
    // The review of an unfinished draft, which its address opens.
    const mine = () =>
      ask(page, '/instances?state=draft&limit=50').then(({ items }) =>
        items.find(({ subject }) => subject.includes('Sample trays'))
      )
    await until('the draft is on the server', async () => (await mine()) !== undefined)
    const { id } = await mine()
    await page.evaluate((to) => {
      location.hash = to
    }, `#/drafts/${id}/review`)
    await until('the review opens', async () => /review/.test(await addressOf(page)))
    await settled(page)
    const button = main.locator('[data-show-missing]')
    await button.waitFor()
    // The box that would end the words with dots is as wide as they are.
    const cut = await button.evaluate((one) => {
      const text = document.createTreeWalker(one, NodeFilter.SHOW_TEXT).nextNode()
      const words = document.createRange()
      words.selectNodeContents(text)
      const { width: wide } = words.getBoundingClientRect()
      for (let box = text.parentElement; box !== one.parentElement; box = box.parentElement) {
        const style = getComputedStyle(box)
        const around = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
        const room = around.reduce(
          (sum, side) => sum - Number.parseFloat(style[side]),
          box.getBoundingClientRect().width
        )
        if (style.overflowX !== 'visible' && wide > room + 0.1) return true
      }
      return false
    })
    await shot(page, `phone-${width}-review-missing`)
    assert.equal(cut, false, `the button is cut at ${width} px`)
    await page.context().close()
  }
})

await step('routing', async () => {
  const page = await open(DESK)
  await ready(page)
  await task(page, 'routing')
  const main = product(page)
  await main.locator('[data-diagram]').waitFor({ timeout: 15_000 })
  await page.waitForTimeout(600)
  await shot(page, 'desk-routing')
  // After the manager approves, where a committee would stand.
  await main.locator('[data-add-step="2"]').first().click()
  const name = main.locator('input[data-step-name], [data-step-name] input').first()
  await name.fill('Budget committee')
  await name.press('Enter')
  await main.getByText('Budget committee').first().waitFor()
  await page.waitForTimeout(1_200)
  await shot(page, 'desk-routing-changed')
  await main.locator('[data-publish]').click()
  await page.waitForTimeout(1_200)
  await shot(page, 'desk-publish')
  await main.locator('dialog button[type=submit]').last().click()
  await main
    .locator('dialog')
    .waitFor({ state: 'detached', timeout: 15_000 })
    .catch(() => {})
  await main.getByText('Version 2').first().waitFor({ timeout: 15_000 })
  await shot(page, 'desk-published')
  // Two people on one form.
  await page.locator('[data-second]').click()
  await settled(page, 'second')
  await page.waitForTimeout(1_000)
  await shot(page, 'desk-routing-two')
})

await step('late', async () => {
  const page = await open(DESK)
  await ready(page)
  await task(page, 'late')
  await page.waitForTimeout(1_000)
  await shot(page, 'desk-reports')
  const main = product(page)
  await main.locator('a[href="/requests"]').first().click()
  await settled(page)
  await main.locator('[data-row]').first().waitFor()
  await page.waitForTimeout(800)
  await main.getByText('Export', { exact: true }).first().click()
  await main.getByRole('menuitem', { name: /CSV/i }).first().click()
  await page.locator('[data-file=csv] table').waitFor({ timeout: 40_000 })
  await shot(page, 'desk-csv')
})

await step('people and sign-in', async () => {
  const page = await open(DESK)
  await ready(page)
  await live(page)
  await page.locator('[data-tasks]').click()
  await page.locator('[data-task-panel]').waitFor()
  await shot(page, 'desk-tasks')
  await page.locator('[data-close-tasks]').click()
  await who(page).click()
  await shot(page, 'desk-view-as')
  assert.deepEqual(
    (
      await page
        .locator('[data-view-as]')
        .evaluateAll((rows) => rows.slice(0, 6).map((row) => row.dataset.viewAs))
    ).map((email) => email.split('.')[0]),
    ['monica', 'diane', 'james', 'robert', 'priya', 'eric']
  )
  await page.keyboard.press('Escape')
  for (const email of [
    'james.caldwell@example.org',
    'robert.lindqvist@example.org',
    'priya.natarajan@example.org',
  ]) {
    await viewAs(page, email)
  }
  assert.match(await who(page).textContent(), /Priya Natarajan/)
  // The request that one person has open in the inbox is no page of the next one.
  await viewAs(page, 'diane.kaplan@example.org')
  await until('a request opens', async () => /\/inbox\?.*request=/.test(await addressOf(page)))
  await viewAs(page, 'james.caldwell@example.org')
  assert.equal(await product(page).getByText('You do not have access').count(), 0)
  // Another person stays on a page that they may open, and gets their inbox otherwise.
  await product(page).locator('a[href="/requests"]').first().click()
  await until('the list opens', async () => /\/requests$/.test(await addressOf(page)))
  await viewAs(page, 'eric.halvorsen@example.org')
  assert.match(await addressOf(page), /\/requests$/)
  await product(page).locator('a[href="/people"]').first().click()
  await until('the people open', async () => /\/people$/.test(await addressOf(page)))
  await viewAs(page, 'diane.kaplan@example.org')
  assert.match(await addressOf(page), /\/(inbox(\?.*)?)?$/)
  // The product's own way out and in.
  const main = product(page)
  await main.locator('[data-account]').first().click()
  await main.locator('[data-logout]').click()
  await main.locator('[data-person]').first().waitFor({ timeout: 15_000 })
  // What was said about the page before goes with it.
  await until(
    'the notice goes',
    async () => (await page.getByText('has no access to that page').count()) === 0
  )
  await shot(page, 'desk-sign-in')
  // Nobody has a page there, so choosing somebody in the bar says nothing about it.
  await viewAs(page, 'james.caldwell@example.org')
  assert.equal(await page.getByText('has no access to that page').count(), 0)
  await product(page).locator('[data-account]').first().click()
  await product(page).locator('[data-logout]').click()
  await main.locator('[data-person]').first().waitFor({ timeout: 15_000 })
  await main.locator('[data-person]', { hasText: 'Monica Alvarez' }).first().click()
  await until('the bar follows the sign-in', async () =>
    /Monica Alvarez/.test((await who(page).textContent()) ?? '')
  )
  await settled(page)
})

/** Every page opens from its address alone, as after a reload or from a link in an email. */
async function rooms(options, at, scheme, wanted) {
  const page = await open({ ...options, colorScheme: scheme }, `${PAGE}#/requests`)
  await ready(page)
  await live(page)
  await viewAs(page, 'eric.halvorsen@example.org')
  const numberOf = async (subject) =>
    (await ask(page, `/instances?q=${encodeURIComponent(subject)}&limit=2`)).items[0].number
  const signed = await numberOf('Privileged access platform, three years')
  const returned = await numberOf('Digital twins for aging highway bridges')
  const everybody = await ask(page, '/admin/users')
  const diane = (everybody.items ?? everybody).find((each) => each.displayName === 'Diane Kaplan')
  const pages = {
    requests: '/requests',
    overdue: '/requests?view=overdue',
    completed: `/requests/${signed}`,
    returned: `/requests/${returned}?panel=activity`,
    forms: '/forms',
    'builder-fields': '/forms/purchase-requisition/edit/fields',
    'builder-workflow': '/forms/travel-authorization/edit/workflow',
    'builder-permissions': '/forms/purchase-requisition/edit/permissions',
    reports: '/reports',
    'report-of-a-form': '/reports/purchase-requisition',
    'audit-log': '/audit',
    people: '/people',
    person: `/people/${diane.id}`,
    groups: '/groups',
    access: '/access',
    connections: '/connections',
    email: '/email',
    search: '/search?q=workstations',
  }
  for (const [name, address] of Object.entries(pages)) {
    if (!wanted.includes('all') && !wanted.includes(name)) continue
    await page.evaluate((to) => {
      location.hash = to
    }, `#${address}`)
    await until(`${address} opens`, async () => (await addressOf(page))?.includes(address) === true)
    await settled(page)
    await page.waitForTimeout(900)
    const failure = product(page).getByText(/did not load|does not exist|session has ended/)
    if ((await failure.count()) > 0) {
      failed.push(address)
      say(`FAIL  ${at}: ${address} says ${await failure.first().textContent()}`)
    }
    await shot(page, `${at}-${name}`)
    if (name === 'returned') {
      await product(page).getByRole('button', { name: 'Show changes' }).click()
      await product(page).locator('[data-change]').first().waitFor()
      await shot(page, `${at}-${name}-changes`)
    }
    if (name === 'completed') {
      const mark = product(page).locator('[data-signature]').last()
      await mark.scrollIntoViewIfNeeded({ timeout: 2_000 }).catch(() => {})
      await shot(page, `${at}-${name}-signature`)
    }
  }
}
await step('light pages', () => rooms(DESK, 'desk', 'light', ['all']))
await step('dark pages', () =>
  rooms({ ...DESK, viewport: { width: 1280, height: 800 } }, 'laptop-dark', 'dark', [
    'requests',
    'completed',
    'returned',
    'builder-workflow',
    'reports',
    'audit-log',
    'connections',
  ])
)
await step('phone pages', () => rooms(PHONE, 'phone', 'light', ['all']))

await step('theme and reload', async () => {
  const context = await browser.newContext({ locale: 'en-US', ...DESK })
  const page = await open(DESK, PAGE, context)
  await ready(page)
  await viewAs(page, 'eric.halvorsen@example.org')
  const main = product(page)
  await main.locator('[data-account]').first().click()
  await main.getByRole('menuitem', { name: 'Theme' }).click()
  await main.getByRole('menuitemradio', { name: 'Dark' }).click()
  await page.keyboard.press('Escape')
  await until('the page follows the theme', () =>
    page.evaluate(() => document.documentElement.style.colorScheme === 'dark')
  )
  await main.locator('a[href="/people"]').first().click()
  await until('the address follows', async () => /\/people$/.test(await addressOf(page)))
  await saved(page)
  await rest(page)
  await shot(page, 'desk-dark')
  await page.reload({ waitUntil: 'commit' })
  await ready(page)
  assert.match(await addressOf(page), /\/people$/)
  assert.match(await who(page).textContent(), /Eric Halvorsen/)
  assert.equal(await page.locator('[data-task-panel]').count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), 'dark')
  await page.getByRole('button', { name: 'Workspace menu' }).click()
  await shot(page, 'desk-dark-menu')
  await page.getByRole('menuitem', { name: 'About this workspace' }).click()
  await shot(page, 'desk-dark-about')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Workspace menu' }).click()
  await page.getByRole('menuitem', { name: /Move the clock/ }).click()
  await page.waitForTimeout(4_500)
  await settled(page)
  await shot(page, 'desk-dark-next-day')
  await page.getByRole('button', { name: 'Workspace menu' }).click()
  await page.locator('[data-reset]').click()
  await shot(page, 'desk-dark-reset')
  await page.getByRole('button', { name: 'Reset workspace' }).click()
  await page.locator('#loading').waitFor({ state: 'visible' })
  await ready(page)
  assert.match(await who(page).textContent(), /Diane Kaplan/)
})

for (const colorScheme of ['light', 'dark']) {
  await step(`phone ${colorScheme}`, async () => {
    const page = await open({ ...PHONE, colorScheme })
    await ready(page)
    await page.waitForTimeout(500)
    await shot(page, `phone-${colorScheme}-start`)
    await page.locator('[data-tasks]').click()
    await page.locator('[data-task-panel]').waitFor()
    await shot(page, `phone-${colorScheme}-tasks`)
    await task(page, 'approve')
    await shot(page, `phone-${colorScheme}-approve`)
    await product(page).locator('[data-tab-value=overview]').first().click()
    await saysThePath(product(page))
    await shot(page, `phone-${colorScheme}-steps`)
    await product(page).locator('[data-tab-value=request]').first().click()
    await product(page).locator('[data-outcome=approve]').first().click()
    await page.waitForTimeout(1_800)
    await shot(page, `phone-${colorScheme}-approved`)
    await who(page).click()
    await shot(page, `phone-${colorScheme}-view-as`)
    await page.locator('[data-view-as="monica.alvarez@example.org"]').click()
    await until('Monica is the person', async () => /Monica/.test(await who(page).textContent()))
    await page.waitForTimeout(300)
    await settled(page)
    await page.locator('[data-outbox]').click()
    await page.waitForTimeout(400)
    await shot(page, `phone-${colorScheme}-outbox`)
    await page.locator('[data-mail]').first().click()
    await page.locator('[data-letter]').waitFor()
    await shot(page, `phone-${colorScheme}-message`)
    await page.goBack()
    await page.getByRole('button', { name: 'Workspace menu' }).click()
    await shot(page, `phone-${colorScheme}-menu`)
    const [width, inner] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth,
    ])
    assert.ok(width <= inner, `the page is ${width} px wide on ${inner}`)
    if (colorScheme === 'dark') return
    // The work is there after a reload.
    await page.keyboard.press('Escape')
    await saved(page)
    await rest(page)
    await page.reload({ waitUntil: 'commit' })
    await ready(page)
    assert.match(await who(page).textContent(), /Monica Alvarez/)
    await page.locator('[data-outbox]').click()
    await page.locator('[data-mail="james.caldwell@example.org"]').first().waitFor()
    await shot(page, 'phone-light-reloaded')
  })
}

await step('sandboxed frame', async () => {
  for (const path of ['/same', '/opaque']) {
    const page = await open(DESK, `${outer}${path}`)
    const inner = page.frameLocator('iframe')
    await inner.locator('#loading').waitFor({ state: 'hidden', timeout: 60_000 })
    await inner.locator('[data-tasks]').click()
    await inner.locator('[data-task=approve]').click()
    await inner
      .frameLocator('[data-pane=main] iframe[data-live]')
      .locator('[data-outcome=approve]')
      .first()
      .waitFor({ timeout: 20_000 })
    await page.waitForTimeout(800)
    await shot(page, `framed${path.replace('/', '-')}`)
    say(`${path}: ${await inner.locator('[data-keeping]').textContent()}`)
    await page.context().close()
  }
})

await step('a link into the page', async () => {
  const page = await open(DESK, `${PAGE}#late`)
  await ready(page)
  await until('the task opens', async () => /\/reports/.test((await addressOf(page)) ?? ''))
  const other = await open(DESK, `${PAGE}#/requests?view=overdue`)
  await ready(other)
  await until('the address opens', async () => /view=overdue/.test((await addressOf(other)) ?? ''))
})

await browser.close()
say(`${failed.length} steps failed, ${problems.length} problems on the pages`)
process.exit(failed.length + problems.length === 0 ? 0 : 1)
