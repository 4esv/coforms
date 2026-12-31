import type { Page } from 'playwright'
import { type Colour, contrast, over } from './contrast.js'

// ADR 0025, WCAG 2.2 AA: what a person needs who hears the page or uses it
// from the keyboard. Each check answers the faults it found, in words that name
// the element, so a suite expects an empty list. They read the page as the
// browser made it and need no package.

/** Every fault of the page that shows. */
export async function faultsOfAccess(page: Page): Promise<readonly string[]> {
  return [...(await faultsOfNames(page)), ...(await faultsOfContrast(page))]
}

/**
 * Names, roles and structure: a language and a title, one main region, one
 * first heading and no gap in the levels, a name on every control, no id twice
 * and no reference to an id that is not there, and no control inside another.
 */
export function faultsOfNames(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const faults: string[] = []
    const shown = (element: Element): boolean =>
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      element.closest('[aria-hidden="true"], [inert]') === null
    const all = (selector: string): Element[] =>
      [...document.querySelectorAll(selector)].filter(shown)
    const say = (element: Element): string => {
      const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
      const data = [...element.attributes]
        .filter(({ name }) => /^(data-|role|type|name|href)/.test(name))
        .slice(0, 4)
        .map(({ name, value }) => `${name}="${value.slice(0, 30)}"`)
      return `<${element.tagName.toLowerCase()} ${data.join(' ')}>${text}`
    }
    const textOf = (element: Element): string => {
      let text = ''
      for (const node of element.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) text += node.textContent
        else if (node instanceof Element && node.getAttribute('aria-hidden') !== 'true') {
          text += ` ${node.getAttribute('aria-label') ?? node.getAttribute('alt') ?? textOf(node)}`
        }
      }
      return text.trim()
    }
    const nameOf = (element: Element): string => {
      const by = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      const named = by.map((id) => document.getElementById(id)).filter((one) => one !== null)
      if (named.length > 0) return named.map(textOf).join(' ').trim()
      const label = element.getAttribute('aria-label')
      if (label !== null && label.trim() !== '') return label
      const labels = (element as HTMLInputElement).labels
      if (labels !== null && labels !== undefined && labels.length > 0) {
        return [...labels].map(textOf).join(' ').trim()
      }
      if (element.matches('input, select, textarea')) return element.getAttribute('title') ?? ''
      return textOf(element) || (element.getAttribute('title') ?? '')
    }

    if ((document.documentElement.lang ?? '') === '') faults.push('the page names no language')
    if (document.title.trim() === '') faults.push('the page has no title')
    const mains = all('main, [role="main"]').length
    if (mains !== 1) faults.push(`${mains} main regions, not one`)

    // An open dialog is a page of its own to a screen reader.
    const layer = all('dialog[open], [role="dialog"][aria-modal="true"]').at(-1)
    const headings = [...(layer ?? document).querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(shown)
    if (layer === undefined) {
      const first = headings.filter((heading) => heading.tagName === 'H1').length
      if (first !== 1) faults.push(`${first} headings of level 1, not one`)
      let level = 0
      for (const heading of headings) {
        const next = Number(heading.tagName.slice(1))
        if (level > 0 && next > level + 1) {
          faults.push(`a heading of level ${next} after level ${level}: ${say(heading)}`)
        }
        level = next
      }
    }

    const CONTROLS =
      'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"],' +
      '[role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"],' +
      '[role="textbox"], [role="tab"], [role="menuitem"], [role="menuitemradio"],' +
      '[role="menuitemcheckbox"], [role="option"], [role="slider"]'
    for (const control of all(CONTROLS)) {
      if (nameOf(control) === '') faults.push(`no name: ${say(control)}`)
      const outer = control.parentElement?.closest('a[href], button')
      if (outer !== null && outer !== undefined) {
        faults.push(`a control inside a control: ${say(control)}`)
      }
      if (Number(control.getAttribute('tabindex') ?? 0) > 0) {
        faults.push(`an order of its own (tabindex): ${say(control)}`)
      }
    }
    for (const image of all(
      'img:not([alt]), svg[role="img"]:not([aria-label], [aria-labelledby])'
    )) {
      if (image.querySelector('title') === null)
        faults.push(`a picture without words: ${say(image)}`)
    }
    for (const group of all(
      '[role="dialog"], dialog[open], [role="radiogroup"], [role="region"]'
    )) {
      if (group.getAttribute('aria-label') === null && nameOf(group) === textOf(group)) {
        if (!group.hasAttribute('aria-labelledby'))
          faults.push(`a region without a name: ${say(group).slice(0, 80)}`)
      }
    }
    const seen = new Set<string>()
    for (const element of document.querySelectorAll('[id]')) {
      if (seen.has(element.id)) faults.push(`an id twice: ${element.id}`)
      seen.add(element.id)
    }
    for (const name of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
      for (const element of all(`[${name}]`)) {
        // A closed menu may name the list that it will open.
        if (name === 'aria-controls' && element.getAttribute('aria-expanded') !== 'true') continue
        const missing = (element.getAttribute(name) ?? '')
          .split(/\s+/)
          .filter((id) => id !== '' && document.getElementById(id) === null)
        if (missing.length > 0) faults.push(`${name} names nothing: ${say(element)}`)
      }
    }
    for (const table of all('table')) {
      if (table.querySelector('thead') !== null && table.querySelector('th') === null) {
        faults.push(`a table without headings: ${say(table)}`)
      }
    }
    return [...new Set(faults)]
  })
}

/**
 * What does not fit the width of the window: the page scrolls
 * sideways, or a control or a heading stands outside and no region scrolls to it.
 */
export function faultsOfWidth(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const wide = document.documentElement.scrollWidth - innerWidth
    const reached = (element: Element): boolean => {
      for (let at = element.parentElement; at !== null; at = at.parentElement) {
        if (getComputedStyle(at).overflowX !== 'visible' && at.scrollWidth > at.clientWidth) {
          return true
        }
      }
      return false
    }
    const out = [...document.querySelectorAll('button, a, input, h1, h2')].filter((element) => {
      if (!element.checkVisibility() || element.closest('.sr-only, [aria-hidden="true"]')) {
        return false
      }
      const { width, right } = element.getBoundingClientRect()
      return width > 0 && right > innerWidth + 1 && !reached(element)
    })
    return [
      ...(wide > 1 ? [`the page is ${wide} px too wide`] : []),
      ...out.map((element) => `out of the window: ${(element.textContent ?? '').trim()}`),
    ]
  })
}

/**
 * Text that is too weak on what stands behind it: 4.5, or 3 for large text
 * (WCAG 1.4.3). The browser mixes the colours, so a token, an overlay and an
 * opacity all count. A control that is off may be weak.
 */
export async function faultsOfContrast(page: Page): Promise<readonly string[]> {
  const found = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const pen = canvas.getContext('2d', { willReadFrequently: true })
    const known = new Map<string, readonly [number, number, number, number]>()
    /** Any way to write a colour, as the browser itself paints it. */
    const read = (text: string): readonly [number, number, number, number] => {
      const held = known.get(text)
      if (held !== undefined) return held
      if (pen === null) throw new Error('no canvas')
      pen.clearRect(0, 0, 1, 1)
      pen.fillStyle = text
      pen.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data
      const colour = [r, g, b, a / 255] as const
      known.set(text, colour)
      return colour
    }
    const texts: {
      text: string
      where: string
      least: number
      colour: readonly [number, number, number, number]
      layers: (readonly [number, number, number, number])[]
    }[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const done = new Set<Element>()
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const element = node.parentElement
      const text = (node.textContent ?? '').trim()
      if (element === null || text === '' || done.has(element)) continue
      done.add(element)
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      if (element.closest('script, style, option, :disabled, [aria-disabled="true"], [inert]'))
        continue
      const box = element.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const style = getComputedStyle(element)
      const size = Number.parseFloat(style.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
      let opacity = 1
      const layers: (readonly [number, number, number, number])[] = []
      for (let at: Element | null = element; at !== null; at = at.parentElement) {
        const own = getComputedStyle(at)
        // A picture behind the text has no one colour, so nobody can say.
        if (own.backgroundImage !== 'none') break
        opacity *= Number(own.opacity)
        const back = read(own.backgroundColor)
        if (back[3] > 0) layers.push(back)
        if (back[3] === 1) break
      }
      const [r, g, b, a] = read(style.color)
      const where = element.closest('[class]')?.className.toString().slice(0, 40) ?? ''
      texts.push({
        text: text.slice(0, 40),
        where,
        least: large ? 3 : 4.5,
        colour: [r, g, b, a * opacity],
        layers,
      })
    }
    return texts
  })
  const faults = new Set<string>()
  for (const { text, where, least, colour, layers } of found) {
    let under: Colour = [255, 255, 255, 1]
    for (const layer of [...layers].reverse()) under = over(layer, under)
    const ratio = contrast(colour, under)
    if (ratio < least - 0.05)
      faults.add(`contrast ${ratio.toFixed(2)}, needs ${least}: "${text}" ${where}`)
  }
  return [...faults]
}

/** One stop of the keyboard. */
export type Stop = {
  readonly what: string
  /** Whether the page shows that the focus is here. */
  readonly marked: boolean
  readonly inView: boolean
}

/**
 * Walk the whole page with Tab (WCAG 2.1.1, 2.1.2, 2.4.3, 2.4.7): the stops,
 * and what is wrong with them. The walk must end, so a region that keeps the
 * focus is a trap; each stop must show its focus and stand in view; and the
 * stops follow the order of the document.
 */
export async function walk(
  page: Page,
  most = 400
): Promise<{ readonly stops: readonly Stop[]; readonly faults: readonly string[] }> {
  const stops: Stop[] = []
  const faults: string[] = []
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.getSelection()?.removeAllRanges()
    ;(globalThis as { __walked?: Element[] }).__walked = []
  })
  for (;;) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => {
      const walked = (globalThis as { __walked?: Element[] }).__walked ?? []
      const at = document.activeElement
      if (at === null || at === document.body || at === document.documentElement) return 'end'
      if (walked[0] === at) return 'end'
      const again = walked.includes(at)
      const last = walked.at(-1)
      const back =
        last !== undefined &&
        !again &&
        (last.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
      walked.push(at)
      const box = at.getBoundingClientRect()
      // The mark may stand on the control or on the box around it.
      const mark = (element: Element | null, depth = 0): boolean => {
        if (element === null || depth > 3) return false
        const style = getComputedStyle(element)
        const ring =
          (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== 'none'
        return ring || mark(element.parentElement, depth + 1)
      }
      const what = `${at.tagName.toLowerCase()} ${(
        at.getAttribute('aria-label') ??
        (at as HTMLInputElement).labels?.[0]?.textContent ??
        at.textContent ??
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40)}`
      return {
        what,
        again,
        back,
        marked: mark(at),
        inView:
          box.width > 0 &&
          box.bottom > 0 &&
          box.right > 0 &&
          box.top < innerHeight &&
          box.left < innerWidth,
      }
    })
    if (stop === 'end') break
    if (stop.again) {
      faults.push(`the focus goes round and never leaves: ${stop.what}`)
      break
    }
    if (stop.back) faults.push(`the focus jumps back: ${stop.what}`)
    if (!stop.marked) faults.push(`the focus does not show: ${stop.what}`)
    if (!stop.inView) faults.push(`the focus is out of view: ${stop.what}`)
    stops.push({ what: stop.what, marked: stop.marked, inView: stop.inView })
    if (stops.length >= most) {
      faults.push(`more than ${most} stops`)
      break
    }
  }
  return { stops, faults }
}

/**
 * A layer takes the focus, a dialog keeps it while Tab goes round, and Escape
 * closes the layer and gives the focus back to what opened it (WCAG 2.1.2,
 * 2.4.3). A menu lets Tab go, as the pattern of a menu says.
 */
export async function faultsOfLayer(
  page: Page,
  open: () => Promise<unknown>
): Promise<readonly string[]> {
  const faults: string[] = []
  const at = () =>
    page.evaluate(() => {
      const element = document.activeElement
      const layer = element?.closest('dialog[open], [role="dialog"], [role="menu"]')
      const words = element?.getAttribute('aria-label') ?? element?.textContent ?? ''
      return {
        layer:
          layer === null || layer === undefined ? 'none' : (layer.getAttribute('role') ?? 'dialog'),
        lost: element === null || element === document.body,
        what: `${element?.tagName.toLowerCase()} ${words.replace(/\s+/g, ' ').trim().slice(0, 40)}`,
      }
    })
  await open()
  await page.waitForTimeout(400)
  const first = await at()
  if (first.layer === 'none') faults.push(`the focus stays outside the layer: ${first.what}`)
  for (let press = 0; press < 12 && first.layer === 'dialog'; press += 1) {
    await page.keyboard.press('Tab')
    const stop = await at()
    // A modal dialog may pass the focus to the browser's own controls.
    if (stop.layer === 'none' && !stop.lost) {
      faults.push(`the focus leaves the open dialog: ${stop.what}`)
      break
    }
  }
  await page.waitForTimeout(400)
  const before = await at()
  // A tip over a control is a layer too, and the first Escape is for it (WCAG 1.4.13).
  const tips = await page
    .locator('[role="tooltip"]')
    .evaluateAll((all) => all.filter((tip) => tip.checkVisibility()).length)
  if (tips > 0) await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  const back = await at()
  if (back.layer !== 'none' || (await page.locator('dialog[open]').count()) > 0) {
    faults.push(`Escape does not close the layer, with the focus on: ${before.what}`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    const stays = (await page.locator('dialog[open]').count()) > 0
    faults.push(stays ? 'a second Escape does not either' : 'a second Escape does')
  } else if (back.lost) faults.push('the focus is lost after the layer closed')
  return faults
}
