import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContextOptions, Page } from 'playwright'
import { expect } from 'vitest'
import { type NewRequestScreen, newRequestScreen, type Paper } from '../tools/ui/new-request.js'
import { SHOWS, toast } from '../tools/ui/parts.js'
import { signInScreen } from '../tools/ui/sign-in.js'
import { evidence, openUniversity, type Seat, type Stage } from './stage.js'

// ADR 0025: what the journeys share. A journey is one request through the
// hands of several people, each at a browser of their own. It uses only what
// stands on the screen: no call of the API, no address of an internal page.
// Each act is timed from the press to its result, and COFORMS_TEST_JOURNEY
// names a folder for the times and one picture of each act, in order.

/** One person at their browser. */
export type Person = Omit<Seat, 'api'> & { readonly name: string }

/** A phone of 390 x 844 with a touch screen. */
export const PHONE: BrowserContextOptions = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}

export type Journey = {
  readonly origin: string
  /** Open a browser, choose the person on the sign-in page and arrive in the product. */
  readonly enter: (name: string, options?: BrowserContextOptions) => Promise<Person>
  /**
   * One act: a press and the result that the person waits for. Answers the
   * milliseconds between the two.
   */
  readonly act: (
    who: Person,
    title: string,
    press: () => Promise<unknown>,
    result: () => Promise<unknown>
  ) => Promise<number>
}

export type Campus = {
  /** Run one journey. Its people leave at the end, and no page of theirs may have broken. */
  readonly journey: (letter: string, body: (journey: Journey) => Promise<void>) => Promise<void>
  readonly stop: () => Promise<void>
}

/** The university for the journeys of one suite. */
export async function openCampus(name: string): Promise<Campus> {
  const house = await openUniversity(name)
  return {
    journey: (letter, body) => run(house, letter, body),
    stop: () => house.stop(),
  }
}

async function run(
  house: Stage,
  letter: string,
  body: (journey: Journey) => Promise<void>
): Promise<void> {
  const people: Person[] = []
  const folder = process.env.COFORMS_TEST_JOURNEY ?? ''
  if (folder !== '') mkdirSync(folder, { recursive: true })
  let count = 0
  const act: Journey['act'] = async (who, title, press, result) => {
    count += 1
    const from = performance.now()
    await press()
    await result()
    const took = Math.round(performance.now() - from)
    if (folder !== '') {
      const number = `${letter}${String(count).padStart(2, '0')}`
      const file = `${number}-${who.name.split(' ')[0]}-${title.replace(/[^\w]+/g, '-')}.jpg`
      appendFileSync(join(folder, 'times.tsv'), `${number}\t${took}\t${who.name}\t${title}\n`)
      await who.page.screenshot({ path: join(folder, file), type: 'jpeg', quality: 80 })
    }
    return took
  }
  const enter: Journey['enter'] = async (name, options) => {
    const person: Person = { ...(await house.door(options)), name }
    people.push(person)
    const door = signInScreen(person.page, house.origin)
    await door.open()
    await door.choose(name)
    return person
  }
  try {
    await body({ origin: house.origin, enter, act })
    for (const person of people) {
      expect(person.faults, `the page of ${person.name} broke`).toEqual([])
    }
  } catch (error) {
    await evidence(people)
    throw error
  } finally {
    for (const person of people) await person.close()
  }
}

/** A quotation as a vendor sends it: one page of PDF. */
export function quotation(name: string): Paper {
  const words = 'BT /F1 18 Tf 72 720 Td (Quotation Q-2291, valid for 60 days) Tj ET'
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${words.length} >>\nstream\n${words}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let text = '%PDF-1.4\n'
  const places = parts.map((part, index) => {
    const at = text.length
    text += `${index + 1} 0 obj\n${part}\nendobj\n`
    return at
  })
  const start = text.length
  const rows = places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  text += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${rows}`
  text += `trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(text, 'latin1') }
}

export type Purchase = {
  readonly title: string
  readonly lines: readonly (readonly [string, number, number])[]
  readonly total: number
  readonly paper?: Paper
}

/** What the purchase calls its steps, by their keys. The one place that names them. */
export const STEP = {
  department: 'Manager approval',
  procurement: 'Procurement review',
  finance: 'Finance approval',
  executive: 'Executive approval',
} as const

/** A small purchase: the department and procurement decide on it, finance does not. */
export const chairs = (title: string, item = 'Task chair, adjustable'): Purchase => ({
  title,
  // What it lists is what it is about: a picture of it goes to people who decide on such things.
  lines: [[item, 4, 310]],
  total: 1298.5,
})

/** The 15th of the month after the next one, the way a person writes it. */
function soon(): string {
  const day = new Date()
  day.setMonth(day.getMonth() + 2, 15)
  return `${day.getMonth() + 1}/${day.getDate()}/${day.getFullYear()}`
}

/** Fill in a purchase requisition from the first question to the last. */
export async function fillPurchase(form: NewRequestScreen, what: Purchase): Promise<void> {
  await form.write('title', what.title)
  await form.choose('department', 'Civil Engineering')
  await form.writeDate('needed_by', soon())
  await form.write('delivery_location', 'Whitlock Hall, room 118')
  await form.write('vendor_name', 'Halden Instruments')
  await form.pick('vendor_status', 'Active vendor')
  await form.fillRows(what.lines)
  await form.writeNumber('total', what.total)
  await form.pick('fund_type', 'Department operating budget')
  await form.write('cost_center', 'CE-4410')
  await form.write('business_purpose', 'The present equipment is out of service and has no repair.')
  await form.pick('sourcing', 'Competitive quotations')
  if (what.paper !== undefined) await form.attach('quotations', what.paper)
  await form.saved()
}

/** File a purchase from any page to the end. Answers its number, as the page says it. */
export async function filePurchase(
  { origin, act }: Journey,
  who: Person,
  what: Purchase
): Promise<string> {
  const form = newRequestScreen(who.page, origin)
  await form.begin('Purchase requisition')
  await fillPurchase(form, what)
  await form.toReview()
  await act(who, `submits ${what.title}`, () => form.next.click(), arrived(who.page))
  return numberSaid(who.page)
}

/** The page of a request is there after its form went out. */
export const arrived = (page: Page) => async (): Promise<void> => {
  await page.waitForURL(/\/requests\/(?!new)[^/]+$/, { timeout: SHOWS })
  await page.locator('[data-status-line]').waitFor({ timeout: SHOWS })
}

/** "Submitted as REQ-1042. Waiting on ...": the number that a person writes down. */
export async function numberSaid(page: Page): Promise<string> {
  const said = toast(page).filter({ hasText: /submitted as REQ-/i })
  await said.waitFor({ timeout: SHOWS })
  const number = /REQ-\d+/.exec(await said.innerText())?.[0]
  if (number === undefined) throw new Error('the product did not say the number of the request')
  return number
}
