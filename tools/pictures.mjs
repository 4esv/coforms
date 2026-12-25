#!/usr/bin/env node
// DE-1, ADR 0025: the pictures of the README and the documentation site. It
// opens a demo server that holds the demo university (`seed demo --profile
// organization`) in Chromium, once in light and once in dark, and writes each
// picture as WebP, which Chromium itself encodes.
//
//   node tools/pictures.mjs [url] [folder] [name ...]
//
// The defaults are http://localhost:8080 and docs/assets. Take them again when
// the interface changes, and look at each one before you commit it. A picture
// over its size limit ends the run with 1.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const [url = 'http://localhost:8080', folder = 'docs/assets', ...only] = process.argv.slice(2)
const out = resolve(folder)
mkdirSync(out, { recursive: true })

const PHONE = {
  viewport: { width: 390, height: 780 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25 }
/** What one picture may weigh, in kilobytes: a page of the guide stays light on a phone. */
const LIMIT = 150

const MAIN = { approver: 'Diane Kaplan', requester: 'Monica Alvarez', owner: 'Eric Halvorsen' }

const read = (page, path) => page.evaluate(async (at) => (await fetch(`/api/v1${at}`)).json(), path)

/** One that this person can approve at once, with no field to fill in. */
const mayApprove = (item) => item.allowedOutcomes?.includes('approve') && !item.needsAnswers

/** Open the first request that `fits`, among the ones that wait for this person. */
const openOwn = async (page, fits) => {
  const { items } = await read(page, '/inbox/requests?tab=assigned&limit=100')
  const found = items.find(fits) ?? items[0]
  if (found === undefined) throw new Error('nothing waits for this person')
  await page.goto(`${url}/requests/${found.number ?? found.id}`)
}

const PICTURES = [
  { name: 'sign-in', on: PHONE, open: async () => {} },
  {
    name: 'inbox',
    person: MAIN.approver,
    on: DESK,
    open: async (page) => {
      await page.goto(`${url}/inbox`)
      const { items } = await read(page, '/inbox/requests?tab=assigned&limit=100')
      const ready = items.find(
        (item) => mayApprove(item) && item.flowSlug === 'purchase-requisition'
      )
      if (ready !== undefined)
        await page.locator(`[data-inbox-list] [data-row="${ready.id}"]`).click()
      await page.locator('[data-outcome="approve"]:visible').first().waitFor()
    },
  },
  { name: 'requests', person: MAIN.owner, on: DESK, open: (page) => page.goto(`${url}/requests`) },
  {
    name: 'request',
    person: MAIN.owner,
    on: DESK,
    open: async (page) => {
      const { items } = await read(page, '/instances?flow=purchase-requisition&limit=100')
      const found = items.find((item) => item.state === 'waiting' && item.stepIndex > 2) ?? items[0]
      await page.goto(`${url}/requests/${found.number}`)
    },
  },
  { name: 'decide', person: MAIN.approver, on: PHONE, open: (page) => openOwn(page, mayApprove) },
  {
    name: 'committee',
    person: 'Robert Lindqvist',
    on: PHONE,
    open: async (page) => {
      const isVote = (item) =>
        item.flowSlug === 'contract-review' && /committee/.test(item.currentStep)
      await openOwn(page, isVote)
      await page.locator('[data-tab-value="overview"]:visible').first().click()
    },
  },
  {
    name: 'new-request',
    person: MAIN.requester,
    on: DESK,
    open: (page) => page.goto(`${url}/requests/new/travel-authorization`),
  },
  {
    name: 'fields',
    person: MAIN.owner,
    on: DESK,
    open: (page) => page.goto(`${url}/forms/travel-authorization/edit/fields`),
  },
  {
    name: 'workflow',
    person: MAIN.owner,
    on: DESK,
    open: (page) => page.goto(`${url}/forms/travel-authorization/edit/workflow`),
  },
  {
    name: 'report',
    person: MAIN.owner,
    on: DESK,
    open: (page) => page.goto(`${url}/reports/travel-authorization`),
  },
  {
    name: 'slow-step',
    person: MAIN.owner,
    on: PHONE,
    open: async (page) => {
      await page.goto(`${url}/reports/travel-authorization`)
      const chart = page.getByRole('heading', { name: 'Time by step' })
      await chart.waitFor()
      await chart.evaluate((node) => {
        node.style.scrollMarginTop = '80px'
        node.scrollIntoView({ block: 'start' })
      })
    },
  },
]

const browser = await chromium.launch()
const encoder = await browser.newPage()
let wrong = 0

/** Sign in as a person of the demo, as the sign-in page does, and wait for the product. */
const signIn = async (page, name) => {
  const answer = await page.request.post(`${url}/api/v1/auth/demo`, {
    data: { principal: name },
    headers: { origin: new URL(url).origin },
  })
  if (!answer.ok()) throw new Error(`${name} cannot sign in: ${answer.status()}`)
  await page.goto(`${url}/inbox`)
  await page.getByRole('heading', { level: 1 }).first().waitFor()
}

const encode = (png) =>
  encoder.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d').drawImage(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.72).split(',')[1]
  }, png)

for (const picture of PICTURES) {
  if (only.length > 0 && !only.includes(picture.name)) continue
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({
      ...picture.on,
      colorScheme,
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'America/New_York',
    })
    const name = `${picture.name}-${colorScheme}`
    try {
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      if (picture.person === undefined) await page.goto(url)
      else await signIn(page, picture.person)
      await picture.open(page)
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(800)
      const webp = Buffer.from(await encode((await page.screenshot()).toString('base64')), 'base64')
      writeFileSync(join(out, `${name}.webp`), webp)
      const size = Math.round(webp.length / 1024)
      const over = size > LIMIT
      if (over) wrong += 1
      process.stdout.write(`${name}.webp ${size} kB${over ? `, over ${LIMIT}` : ''}\n`)
    } catch (error) {
      wrong += 1
      process.stdout.write(`${name} failed: ${error.message.split('\n')[0]}\n`)
    }
    await context.close()
  }
}
await browser.close()
process.exit(wrong === 0 ? 0 : 1)
