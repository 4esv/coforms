// Issue #290, ADR 0009: the interface kit. Plain DOM builders over the tokens
// of app.css, shared by every page. It holds no state, calls no API and
// decides nothing (A9); the pure functions take the time they compare with
// (I6).

import { givenName } from './format.js'

/** What an element may contain; null, undefined and false render nothing. */
export type Child = Node | string | number | null | undefined | false | readonly Child[]

type Listeners = {
  readonly [K in keyof HTMLElementEventMap as `on${Capitalize<K>}`]?: (
    event: HTMLElementEventMap[K]
  ) => void
}

/** The properties of one element; an unknown key is a property or an attribute. */
export type Props = Listeners & {
  readonly class?: string | undefined
  readonly dataset?: Readonly<Record<string, string | undefined>>
  readonly aria?: Readonly<Record<string, string | boolean | undefined>>
  readonly attributes?: Readonly<Record<string, string | boolean | undefined>>
  readonly [name: string]: unknown
}

/** Build one element. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null) continue
    if (name === 'class') element.className = String(value)
    else if (name === 'dataset') {
      for (const [key, entry] of Object.entries(value as Record<string, string | undefined>)) {
        if (entry !== undefined) element.dataset[key] = entry
      }
    } else if (name === 'aria') {
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (entry !== undefined) element.setAttribute(`aria-${key}`, String(entry))
      }
    } else if (name === 'attributes') {
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        attribute(element, key, entry)
      }
    } else if (/^on[A-Z]/.test(name)) {
      element.addEventListener(name.slice(2).toLowerCase(), value as EventListener)
    } else if (name in element) {
      ;(element as unknown as Record<string, unknown>)[name] = value
    } else attribute(element, name, value)
  }
  append(element, children)
  return element
}

function attribute(element: Element, name: string, value: unknown): void {
  if (value === undefined || value === null || value === false) return
  element.setAttribute(name, value === true ? '' : String(value))
}

/** Append children to a host, flattening arrays and dropping the empty ones. */
export function append(host: Node, children: Child): void {
  if (children === null || children === undefined || children === false) return
  if (Array.isArray(children)) {
    for (const child of children) append(host, child)
    return
  }
  host.appendChild(
    children instanceof Node ? children : document.createTextNode(String(children as string))
  )
}

/** The icons, as 20 by 20 stroke paths. */
const ICONS = {
  home: 'M3 9.5 10 3.5l7 6M5 8.5V16.5h10V8.5M8.5 16.5v-4.5h3v4.5',
  forms: 'M5 2.5h7l3.5 3.5v11.5H5zM12 2.5V6h3.5M7.5 9.5h5M7.5 12.5h5',
  stack: 'M10 3 17 6.5 10 10 3 6.5zM3 10l7 3.5L17 10M3 13.5 10 17l7-3.5',
  people:
    'M7.5 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 16.5c0-3 2.5-4.5 5.5-4.5s5.5 1.5 5.5 4.5M13 4a2.8 2.8 0 0 1 0 5.3M15 12.3c1.8.7 3 2 3 4.2',
  person: 'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3.5 17c0-3 3-4.5 6.5-4.5s6.5 1.5 6.5 4.5',
  activity: 'M2.5 10.5h3.5l2.5-6 3.5 11 2.5-5h3',
  more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
  plus: 'M10 4v12M4 10h12',
  check: 'M4 10.5 8 14.5 16 5.5',
  close: 'M5 5l10 10M15 5 5 15',
  right: 'M7.5 4.5 13 10l-5.5 5.5',
  left: 'M12.5 4.5 7 10l5.5 5.5',
  down: 'M4.5 7.5 10 13l5.5-5.5',
  up: 'M4.5 12.5 10 7l5.5 5.5',
  clock: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 6v4.3l2.8 1.7',
  undo: 'M7 4 3.5 7.5 7 11M3.5 7.5H12a4.5 4.5 0 0 1 0 9H8',
  mail: 'M3 5h14v10H3zM3 5.5l7 5.5 7-5.5',
  print: 'M6 7.5V3h8v4.5M6 13.5H3.5v-6h13v6H14M6 11.5h8V17H6z',
  edit: 'M4 16l.8-3.5L13 4.3l2.7 2.7-8.2 8.2z',
  trash: 'M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.7 11h7.6l.7-11',
  copy: 'M7 7h9.5v9.5H7zM13 7V3.5H3.5V13H7',
  grip: 'M7.5 5h.01M7.5 10h.01M7.5 15h.01M12.5 5h.01M12.5 10h.01M12.5 15h.01',
  search: 'M9 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM13 13l4 4',
  send: 'M17 3 3 8.5l5.5 3L11.5 17z',
  out: 'M12 3.5H4v13h8M8.5 10H17M14 7l3 3-3 3',
  alert: 'M10 3 18 16.5H2zM10 8v4M10 14.2v.01',
  lock: 'M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9',
  eye: 'M2.5 10S5 5 10 5s7.5 5 7.5 5-2.5 5-7.5 5-7.5-5-7.5-5zM10 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  swap: 'M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3',
  branch: 'M5 3.5v13M5 11c6 0 9-1 9-5.5M12 7.5l2-2.5 2 2.5',
  settings: 'M3 6h8M15 6h2M13 4v4M3 14h2M9 14h8M7 12v4',
} as const

export type IconName = keyof typeof ICONS

const SVG = 'http://www.w3.org/2000/svg'

/** One small inline icon; it is decoration, so a control still needs its words. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', ICONS[name])
  svg.appendChild(path)
  return svg
}

export type ButtonKind = 'primary' | 'quiet' | 'danger'

export interface ButtonOptions {
  readonly label: string
  readonly kind?: ButtonKind
  readonly onClick?: (event: MouseEvent) => void
  readonly icon?: IconName
  /** Show only the icon; the label becomes the accessible name. */
  readonly iconOnly?: boolean
  readonly type?: 'button' | 'submit'
  readonly disabled?: boolean
  readonly dataset?: Readonly<Record<string, string | undefined>>
}

/** A button that says what it does. */
export function button(options: ButtonOptions): HTMLButtonElement {
  return h(
    'button',
    {
      type: options.type ?? 'button',
      class: `btn${options.kind === undefined ? '' : ` btn-${options.kind}`}${options.iconOnly === true ? ' btn-icon' : ''}`,
      disabled: options.disabled ?? false,
      dataset: options.dataset ?? {},
      ...(options.onClick === undefined ? {} : { onClick: options.onClick }),
      ...(options.iconOnly === true
        ? { aria: { label: options.label }, title: options.label }
        : {}),
    },
    options.icon === undefined ? null : icon(options.icon),
    options.iconOnly === true ? null : options.label
  )
}

/** A link that looks like a button, for an action that is a page. */
export function linkButton(options: {
  readonly label: string
  readonly href: string
  readonly kind?: ButtonKind
  readonly icon?: IconName
  readonly dataset?: Readonly<Record<string, string | undefined>>
}): HTMLAnchorElement {
  return h(
    'a',
    {
      class: `btn${options.kind === undefined ? '' : ` btn-${options.kind}`}`,
      href: options.href,
      dataset: options.dataset ?? {},
    },
    options.icon === undefined ? null : icon(options.icon),
    options.label
  )
}

/** A person as the interface shows one. */
export interface Person {
  readonly id: string
  readonly displayName: string
}

/** One or two letters for a name: "Ana Ruiz" is AR, "user:ana" is A. */
export function initials(name: string): string {
  const words = givenName(name)
    .replace(/^(user|group|team):/, '')
    .split(/[\s._-]+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
  const first = words[0]?.match(/[\p{L}\p{N}]/u)?.[0] ?? '?'
  const last = words.length > 1 ? (words.at(-1)?.match(/[\p{L}\p{N}]/u)?.[0] ?? '') : ''
  return (first + last).toUpperCase()
}

/** A stable number below `size` for a string (FNV-1a), for a tint. */
export function stableIndex(value: string, size: number): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0
  }
  return hash % size
}

/** The initials of a person on a tint that never changes for that person. */
export function avatar(person: Person): HTMLElement {
  return h(
    'span',
    {
      class: `avatar tint-${stableIndex(person.id, 6)}`,
      title: person.displayName,
      role: 'img',
      aria: { label: person.displayName },
    },
    initials(person.displayName)
  )
}

/** Several people as overlapping avatars, with a count for the rest. */
export function avatarStack(people: readonly Person[], max = 4): HTMLElement {
  const shown = people.length > max ? people.slice(0, max - 1) : people
  const rest = people.slice(shown.length)
  return h(
    'span',
    { class: 'avatars' },
    shown.map((person) => avatar(person)),
    rest.length === 0
      ? null
      : h(
          'span',
          { class: 'avatar', title: rest.map((person) => person.displayName).join(', ') },
          `+${rest.length}`
        )
  )
}

export type Tone = 'plain' | 'info' | 'good' | 'warn' | 'bad'

/** A short state in words. */
export function chip(text: string, tone: Tone = 'plain'): HTMLElement {
  return h('span', { class: `chip chip-${tone}` }, text)
}

export interface DialogAction {
  readonly label: string
  /** What the promise resolves to; absent closes with undefined. */
  readonly value?: string
  readonly kind?: ButtonKind
  /** Runs before the dialog closes; false keeps it open. */
  readonly check?: () => boolean | Promise<boolean>
  readonly dataset?: Readonly<Record<string, string | undefined>>
  readonly disabled?: boolean
}

/** A modal question; it resolves to the value of the chosen action. */
export function dialog(options: {
  readonly title: string
  readonly body?: Child
  readonly actions: readonly DialogAction[]
}): Promise<string | undefined> {
  return new Promise((resolve) => {
    const back = document.activeElement
    let answer: string | undefined
    const close = (): void => {
      if (typeof box.close === 'function') box.close()
      else done()
    }
    const done = (): void => {
      if (!box.isConnected) return
      box.remove()
      if (back instanceof HTMLElement) back.focus()
      resolve(answer)
    }
    const box = h(
      'dialog',
      { class: 'dialog', aria: { label: options.title }, onClose: done },
      h('h2', null, options.title),
      h('div', { class: 'dialog-body' }, options.body),
      h(
        'div',
        { class: 'dialog-actions' },
        options.actions.map((action) =>
          button({
            label: action.label,
            ...(action.kind === undefined ? {} : { kind: action.kind }),
            ...(action.dataset === undefined ? {} : { dataset: action.dataset }),
            ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
            onClick: (event) => {
              const pressed = event.currentTarget as HTMLButtonElement
              void (async () => {
                if (action.check !== undefined) {
                  // A second press waits for the answer to the first.
                  pressed.disabled = true
                  const passed = await action.check()
                  pressed.disabled = false
                  if (!passed) return
                }
                answer = action.value
                close()
              })()
            },
          })
        )
      )
    )
    box.addEventListener('click', (event) => {
      if (event.target === box) close()
    })
    document.body.appendChild(box)
    if (typeof box.showModal === 'function') box.showModal()
    else box.setAttribute('open', '')
  })
}

/** A short notice at the edge of the screen, with one optional action. */
export function toast(
  message: string,
  options: { readonly action?: { readonly label: string; readonly run: () => void } } = {}
): void {
  let region = document.querySelector<HTMLElement>('.notices')
  if (region === null) {
    region = h('div', { class: 'notices', role: 'status', aria: { live: 'polite' } })
    document.body.appendChild(region)
  }
  const action = options.action
  const note = h(
    'div',
    { class: 'notice' },
    h('span', null, message),
    action === undefined
      ? null
      : button({
          label: action.label,
          kind: 'quiet',
          onClick: () => {
            note.remove()
            action.run()
          },
        })
  )
  region.replaceChildren(note)
  setTimeout(() => note.remove(), action === undefined ? 4000 : 8000)
}

let fieldCount = 0

/** A labelled control with its hint and its error. */
export function field(options: {
  readonly label: string
  readonly control: HTMLElement
  readonly hint?: string
  readonly error?: string
}): HTMLElement {
  const { control } = options
  const key = control.id === '' ? `field-${++fieldCount}` : control.id
  control.id = key
  const notes: string[] = []
  const note = (kind: string, text: string | undefined): HTMLElement | null => {
    if (text === undefined || text === '') return null
    notes.push(`${key}-${kind}`)
    return h('span', { class: `field-${kind}`, id: `${key}-${kind}` }, text)
  }
  const hint = note('hint', options.hint)
  const error = note('error', options.error)
  if (notes.length > 0) control.setAttribute('aria-describedby', notes.join(' '))
  if (error !== null) control.setAttribute('aria-invalid', 'true')
  return h(
    'div',
    { class: 'field' },
    h('label', { attributes: { for: key } }, options.label),
    hint,
    control,
    error
  )
}

export interface TabItem {
  readonly key: string
  readonly label: string
  readonly href?: string
  readonly onSelect?: () => void
  readonly count?: number
  readonly dataset?: Readonly<Record<string, string | undefined>>
}

/** A row of tabs; an item with an href is a link, any other is a button. */
export function tabs(items: readonly TabItem[], current: string): HTMLElement {
  return h(
    'nav',
    { class: 'tabs' },
    items.map((item) => {
      const props: Props = {
        class: 'tab',
        dataset: item.dataset ?? {},
        aria: { current: item.key === current ? 'page' : undefined },
        ...(item.onSelect === undefined ? {} : { onClick: item.onSelect }),
      }
      const content = [
        item.label,
        item.count === undefined || item.count === 0
          ? null
          : h('span', { class: 'count' }, item.count),
      ]
      return item.href === undefined
        ? h('button', { type: 'button', ...props }, content)
        : h('a', { href: item.href, ...props }, content)
    })
  )
}

export interface MenuItem {
  readonly label: string
  readonly href?: string
  readonly onSelect?: () => void
  readonly icon?: IconName
  readonly kind?: 'danger'
  readonly current?: boolean
  readonly dataset?: Readonly<Record<string, string | undefined>>
}

/** A menu that opens under its trigger; Escape, a choice or a press outside closes it. */
export function menu(trigger: HTMLElement, items: readonly MenuItem[]): HTMLElement {
  const list = h(
    'div',
    { class: 'menu-list', role: 'menu', hidden: true },
    items.map((item) => {
      const props: Props = {
        class: `menu-item${item.kind === 'danger' ? ' menu-danger' : ''}`,
        role: 'menuitem',
        dataset: item.dataset ?? {},
        aria: { current: item.current === true ? 'true' : undefined },
        onClick: () => {
          set(false)
          item.onSelect?.()
        },
      }
      const content = [item.icon === undefined ? null : icon(item.icon), item.label]
      return item.href === undefined
        ? h('button', { type: 'button', ...props }, content)
        : h('a', { href: item.href, ...props }, content)
    })
  )
  const entries = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>('.menu-item')]
  const outside = (event: Event): void => {
    if (event.target instanceof Node && !wrap.contains(event.target)) set(false)
  }
  const set = (open: boolean): void => {
    if ((list.hidden === false) === open) return
    list.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
    if (open) {
      document.addEventListener('pointerdown', outside, true)
      entries()[0]?.focus()
    } else document.removeEventListener('pointerdown', outside, true)
  }
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.addEventListener('click', () => set(list.hidden !== false))
  const wrap = h(
    'span',
    {
      class: 'menu',
      onKeydown: (event) => {
        if (list.hidden) return
        if (event.key === 'Escape') {
          set(false)
          trigger.focus()
        }
        const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
        if (step === 0) return
        event.preventDefault()
        const all = entries()
        const at = all.indexOf(document.activeElement as HTMLElement)
        all[(at + step + all.length) % all.length]?.focus()
      },
    },
    trigger,
    list
  )
  return wrap
}

/** A state with nothing to show: what that means and what to do next. */
export function empty(options: {
  readonly title: string
  readonly body?: string
  readonly action?: HTMLElement
  readonly dataset?: Readonly<Record<string, string | undefined>>
}): HTMLElement {
  return h(
    'div',
    { class: 'empty', dataset: options.dataset ?? {} },
    h('p', { class: 'empty-title' }, options.title),
    options.body === undefined ? null : h('p', null, options.body),
    options.action
  )
}

/** The class of a step's sheet colour, by the position of the step in its flow. */
export function ply(index: number): string {
  return `ply-${((Math.trunc(index) % 6) + 6) % 6}`
}

/**
 * The short number of a submission. An id that ends in a number shows that
 * number; any other shows the first six characters of the id, so the number
 * leads back to the id and claims no sequence.
 */
export function serialOf(id: string): string {
  const digits = id.match(/(?:^|[^0-9a-z])(\d{1,6})$/i)?.[1]
  if (digits !== undefined && !/^[0-9a-f]{8}-/i.test(id)) return digits.padStart(4, '0')
  return id
    .replace(/[^0-9a-z]/gi, '')
    .slice(0, 6)
    .toUpperCase()
}

/** The printed number of a submission, in form red: "No. 0042". */
export function serial(id: string): HTMLElement {
  return h('span', { class: 'serial', title: id }, `No. ${serialOf(id)}`)
}

const UNITS = [
  { size: 86_400_000, noun: 'day' },
  { size: 3_600_000, noun: 'hour' },
  { size: 60_000, noun: 'minute' },
  { size: 1000, noun: 'second' },
] as const

/** A coarse length of time in words: "3 hours", "1 day". */
export function duration(ms: number): string {
  const span = Math.abs(ms)
  const unit = UNITS.find((entry) => span >= entry.size) ?? UNITS[3]
  const amount = Math.max(1, Math.round(span / unit.size))
  return `${amount} ${unit.noun}${amount === 1 ? '' : 's'}`
}

/** A time against now: "just now", "3 hours ago", "in 2 days". */
export function relativeTime(at: number, now: number): string {
  const delta = at - now
  if (Math.abs(delta) < 45_000) return 'just now'
  return delta < 0 ? `${duration(delta)} ago` : `in ${duration(delta)}`
}
