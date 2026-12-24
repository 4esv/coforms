#!/usr/bin/env node
// DE-1: the pictures of the README and the documentation site. It opens a demo
// server that holds the demo organization (`seed demo --profile organization`)
// in Chromium, once in light and once in dark, and writes each picture as WebP,
// which Chromium itself encodes.
//
//   node tools/pictures.mjs [url] [folder] [name ...]
//
// The defaults are http://localhost:8080 and docs/assets. Take them again when
// the interface changes, and look at each one before you commit it.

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
const DESK = { viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1.25 }

const submissionOf = async (page, flow, step) => {
  const list = await page.evaluate(async () => (await fetch('/api/v1/instances?limit=100')).json())
  const found = list.items.find(
    (item) => item.flowSlug === flow && item.currentStep === step && item.state === 'waiting'
  )
  if (found === undefined) throw new Error(`no ${flow} waits at ${step}`)
  await page.goto(`${url}/?flow=${flow}&instance=${found.id}`)
}

/** Put the open step below the bars that stay at the top. */
const toOpenStep = async (page, below) => {
  const sheet = page.locator('.sheet[data-current]').first()
  await sheet.waitFor()
  await sheet.evaluate((node, gap) => {
    window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY - gap)
  }, below)
}

const PICTURES = [
  { name: 'people', person: undefined, on: PHONE, open: async () => {} },
  {
    name: 'request',
    person: 'Monica Alvarez',
    on: PHONE,
    open: (page) => page.goto(`${url}/?flow=travel-authorization`),
  },
  {
    name: 'committee',
    person: 'Michael Tanaka',
    on: PHONE,
    open: async (page) => {
      await submissionOf(page, 'contract-review', 'review_committee')
      await toOpenStep(page, 170)
    },
  },
  {
    name: 'board',
    person: 'Eric Halvorsen',
    on: DESK,
    open: (page) => page.goto(`${url}/?submissions=1&flow=travel-authorization&view=board`),
  },
  {
    name: 'task',
    person: 'Susan Whitaker',
    on: DESK,
    open: (page) => submissionOf(page, 'travel-authorization', 'cost_review'),
  },
  {
    name: 'builder',
    person: 'Eric Halvorsen',
    on: DESK,
    open: async (page) => {
      await page.goto(`${url}/?flow=travel-authorization&builder=1`)
      await page.locator('main').getByText('4. Cost review').click()
    },
  },
]

const browser = await chromium.launch()
const encoder = await browser.newPage()

for (const picture of PICTURES) {
  if (only.length > 0 && !only.includes(picture.name)) continue
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({
      ...picture.on,
      colorScheme,
      reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    await page.goto(url)
    if (picture.person !== undefined) {
      await page.getByText(picture.person).first().click()
      await page.getByRole('navigation').first().waitFor()
    }
    await picture.open(page)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(800)
    const png = (await page.screenshot()).toString('base64')
    const webp = await encoder.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      canvas.getContext('2d').drawImage(image, 0, 0)
      return canvas.toDataURL('image/webp', 0.75).split(',')[1]
    }, png)
    const file = join(out, `${picture.name}-${colorScheme}.webp`)
    writeFileSync(file, Buffer.from(webp, 'base64'))
    process.stdout.write(`${file} ${Math.round((webp.length * 3) / 4096)} kB\n`)
    await context.close()
  }
}
await browser.close()
