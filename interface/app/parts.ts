// Issue #290: the parts that several pages share: a page head, the route of a
// form as a strip of sheets, and the progress of a submission as a row of
// small ones. Each step keeps its sheet colour in all of them.

import { exactTime, humanize, type RouteStep, trackerLabel } from './format.js'
import type { RowStep } from './rows.js'
import { type Child, h, icon, ply } from './ui.js'

/** The title of a page and what can be done on it. */
export function pageHead(title: string, ...actions: Child[]): HTMLElement {
  return h(
    'div',
    { class: 'page-head' },
    h('h1', null, title),
    h('div', { class: 'page-actions' }, actions)
  )
}

/**
 * A time in short words. The exact one, in the reader's zone, is its tooltip,
 * and a tap shows it in place where there is no pointer to hover with (VT-2).
 */
export function when(
  at: number,
  text: string,
  name = 'muted',
  dataset: Readonly<Record<string, string>> = {}
): HTMLTimeElement {
  const exact = exactTime(at)
  const element = h(
    'time',
    { class: name, dateTime: new Date(at).toISOString(), title: exact, dataset },
    text
  )
  element.addEventListener('click', (event) => {
    if (element.closest('a, summary') !== null) return
    event.preventDefault()
    element.textContent = element.textContent === text ? `${text}, ${exact}` : text
  })
  return element
}

/** The progress of a submission: one small sheet per step. */
export function progress(steps: readonly RowStep[]): HTMLElement | null {
  if (steps.length === 0) return null
  const words = steps.map((step) => `${humanize(step.key)}: ${trackerLabel(step.state)}`).join(', ')
  return h(
    'span',
    { class: 'sheets', role: 'img', aria: { label: words }, title: words },
    steps.map((step, index) =>
      h('i', { class: `sheet-small ${ply(index)}`, dataset: { progress: step.state } })
    )
  )
}

/** The step of a form as a tinted label. */
export function stepTag(key: string, index: number): HTMLElement {
  return h('span', { class: `step-tag ${ply(Math.max(0, index))}` }, humanize(key))
}

/** The route of a form: a strip of tinted sheets with the step names. */
export function routeStrip(route: readonly RouteStep[], detail = false): HTMLElement {
  return h(
    'ol',
    { class: `route-strip${detail ? ' route-detail' : ''}` },
    route.map((step, index) =>
      h(
        'li',
        { class: ply(index), title: detail ? undefined : step.targets.join(', ') },
        h('span', { class: 'route-name' }, step.name),
        detail
          ? h(
              'span',
              { class: 'route-who' },
              index === 0 ? 'You fill this in' : step.targets.join(', '),
              step.conditional ? ', when its condition applies' : null
            )
          : null
      )
    )
  )
}

/** A list row that is one link. */
export function rowLink(
  props: {
    readonly href: string
    readonly dataset?: Readonly<Record<string, string | undefined>>
  },
  ...children: Child[]
): HTMLAnchorElement {
  return h(
    'a',
    { class: 'row', href: props.href, dataset: props.dataset ?? {} },
    children,
    icon('right')
  )
}

/** A titled part of a page. */
export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'part' }, h('h2', null, title), children)
}
