// Issue #294, ADR 0009, A1: the builder's DOM. Every change renders the whole
// builder again and `morph` moves the page from what it shows to what it
// should show, node by node, so the element a person types in stays the same
// element: focus, caret and half-typed words survive a change made elsewhere.

import { type Child, h, type IconName, icon, type Props } from '../ui.js'

type Handler = (event: Event) => void

/** What the builder keeps on an element between two renders. */
type Extra = {
  handlers?: Record<string, Handler>
  /** The value the last render gave, so a value that a person changed is known. */
  rendered?: string
}

const extras = new WeakMap<Element, Extra>()

function extraOf(element: Element): Extra {
  const held = extras.get(element) ?? {}
  extras.set(element, held)
  return held
}

/** One listener for each event type of an element; it calls the newest handler. */
function dispatch(event: Event): void {
  const element = event.currentTarget as Element
  extras.get(element)?.handlers?.[event.type]?.(event)
}

function listen(element: Element, handlers: Record<string, Handler>): void {
  const extra = extraOf(element)
  for (const type of Object.keys(handlers)) {
    if (extra.handlers?.[type] === undefined) element.addEventListener(type, dispatch)
  }
  extra.handlers = handlers
}

/** Build one element whose handlers survive a morph. `key` names it among its siblings. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props & { readonly key?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const plain: Record<string, unknown> = {}
  const handlers: Record<string, Handler> = {}
  for (const [name, value] of Object.entries(props)) {
    if (/^on[A-Z]/.test(name)) {
      if (value !== undefined) handlers[name.slice(2).toLowerCase()] = value as Handler
    } else if (name === 'key') {
      plain.dataset = { ...(plain.dataset as object), key: value }
    } else if (name === 'dataset')
      plain.dataset = { ...(value as object), ...(plain.dataset as object) }
    else if (name !== 'value') plain[name] = value
  }
  const element = h(tag, plain as Props, ...children)
  // The value of a select needs its options, so it is set last.
  if (props.value !== undefined && 'value' in element) {
    ;(element as { value: unknown }).value = props.value
  }
  if (Object.keys(handlers).length > 0) listen(element, handlers)
  if (isText(element) || element instanceof HTMLSelectElement) {
    extraOf(element).rendered = element.value
  }
  return element
}

/** A button of the kit whose handler survives a morph. */
export function press(options: {
  readonly label: string
  readonly onClick: () => void
  readonly icon?: IconName
  readonly iconOnly?: boolean
  readonly kind?: 'primary' | 'quiet' | 'danger'
  readonly disabled?: boolean
  readonly class?: string
  readonly key?: string
  readonly pressed?: boolean
  readonly dataset?: Readonly<Record<string, string | undefined>>
}): HTMLButtonElement {
  const kind = options.kind === undefined ? '' : ` btn-${options.kind}`
  return el(
    'button',
    {
      type: 'button',
      class:
        `btn${kind}${options.iconOnly === true ? ' btn-icon' : ''} ${options.class ?? ''}`.trim(),
      disabled: options.disabled === true,
      ...(options.key === undefined ? {} : { key: options.key }),
      dataset: options.dataset ?? {},
      aria: {
        ...(options.iconOnly === true ? { label: options.label } : {}),
        ...(options.pressed === undefined ? {} : { pressed: options.pressed }),
      },
      ...(options.iconOnly === true ? { title: options.label } : {}),
      onClick: () => options.onClick(),
    },
    options.icon === undefined ? null : icon(options.icon),
    options.iconOnly === true ? null : options.label
  )
}

function isText(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(element.type))
  )
}

/** Whether an input holds text that the draft does not have yet. */
export function isHalfTyped(element: Element): boolean {
  return isText(element) && element.value !== extras.get(element)?.rendered
}

/**
 * Change the children of `host` into `next`. `mine` says that the person's own
 * typing caused this render: the element they type in then keeps its text,
 * also where the draft holds a tidier form of it.
 */
export function morphInto(host: Element, next: readonly Node[], mine: boolean): void {
  morphChildren(host, next, mine)
}

function keyOf(node: Node): string | undefined {
  return node instanceof HTMLElement ? node.dataset.key : undefined
}

function alike(from: Node, to: Node): boolean {
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName) return false
  if (keyOf(from) !== keyOf(to)) return false
  return !(from instanceof HTMLInputElement) || from.type === (to as HTMLInputElement).type
}

function morphChildren(host: Element, next: readonly Node[], mine: boolean): void {
  const old = [...host.childNodes]
  const used = new Set<Node>()
  const byKey = new Map(
    old.flatMap((node) => (keyOf(node) === undefined ? [] : [[keyOf(node), node]]))
  )
  let cursor = 0
  const wanted = next.map((to): Node => {
    const key = keyOf(to)
    let from: Node | undefined
    if (key !== undefined) from = byKey.get(key) as Node | undefined
    else {
      while (
        cursor < old.length &&
        (used.has(old[cursor] as Node) || keyOf(old[cursor] as Node) !== undefined)
      )
        cursor += 1
      from = old[cursor]
      if (from !== undefined && alike(from, to)) cursor += 1
    }
    if (from === undefined || used.has(from) || !alike(from, to)) return to
    used.add(from)
    morphNode(from, to, mine)
    return from
  })
  for (const node of old) if (!used.has(node)) node.remove()
  // The node that holds the focus is never moved: moving it would blur it.
  const active = document.activeElement
  const pinned = wanted.findIndex((node) => used.has(node) && node.contains(active))
  if (pinned !== -1) {
    const pin = wanted[pinned] as ChildNode
    let before: ChildNode = pin
    for (let index = pinned - 1; index >= 0; index -= 1) {
      const node = wanted[index] as ChildNode
      if (before.previousSibling !== node) host.insertBefore(node, before)
      before = node
    }
    let after: ChildNode = pin
    for (const node of wanted.slice(pinned + 1)) {
      if (after.nextSibling !== node) host.insertBefore(node, after.nextSibling)
      after = node as ChildNode
    }
    return
  }
  for (const [index, node] of wanted.entries()) {
    const at = host.childNodes[index] ?? null
    if (at !== node) host.insertBefore(node, at)
  }
}

function morphNode(from: Node, to: Node, mine: boolean): void {
  // A part with listeners of its own stays as it is; its key names what it shows.
  if (from instanceof HTMLElement && from.dataset.keep !== undefined) return
  if (!(from instanceof Element) || !(to instanceof Element)) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue
    return
  }
  for (const { name } of [...from.attributes]) {
    // A person opens and closes a group; a render does not.
    if (from instanceof HTMLDetailsElement && name === 'open') continue
    if (!to.hasAttribute(name)) from.removeAttribute(name)
  }
  for (const { name, value } of [...to.attributes]) {
    if (from instanceof HTMLDetailsElement && name === 'open') continue
    if (from.getAttribute(name) !== value) from.setAttribute(name, value)
  }
  const handlers = extras.get(to)?.handlers
  if (handlers !== undefined || extras.get(from)?.handlers !== undefined)
    listen(from, handlers ?? {})
  morphChildren(from, [...to.childNodes], mine)
  if (from instanceof HTMLInputElement && ['checkbox', 'radio'].includes(from.type)) {
    from.checked = (to as HTMLInputElement).checked
    return
  }
  if (from instanceof HTMLSelectElement) {
    from.value = (to as HTMLSelectElement).value
    return
  }
  if (!isText(from) || !isText(to)) return
  const extra = extraOf(from)
  const changed = extra.rendered !== to.value
  extra.rendered = to.value
  if (from.value === to.value) return
  if (from === document.activeElement) {
    // Half-typed text stays, unless the draft itself has a new value here.
    if (mine || !changed) return
    const { selectionStart, selectionEnd } = caretOf(from)
    from.value = to.value
    if (selectionStart !== null) from.setSelectionRange(selectionStart, selectionEnd)
    return
  }
  from.value = to.value
}

function caretOf(input: HTMLInputElement | HTMLTextAreaElement): {
  readonly selectionStart: number | null
  readonly selectionEnd: number | null
} {
  try {
    return { selectionStart: input.selectionStart, selectionEnd: input.selectionEnd }
  } catch {
    return { selectionStart: null, selectionEnd: null }
  }
}
