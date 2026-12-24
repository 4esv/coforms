// FM-8, FM-3, FM-4, A9, ADR 0020: sign a field by hand or by typing a name,
// and show a signature with its check. The page sends the mark only: the engine
// decides who signed, when and what. A drawing is numbers in a box of 600 by
// 200, and the page builds the path data from them, never from markup.

import type { JsonValue } from './form.js'
import { button, type Child, h, icon } from './ui.js'

/** One signature as the instance read returns it. */
export interface SignatureView {
  readonly field: string
  readonly label?: string
  readonly step: string
  readonly signer: string
  readonly at: number
  readonly method: string
  readonly name?: string
  readonly strokes?: Strokes
  readonly statement: string
  readonly hash?: string
  readonly state: string
  readonly changed: readonly { readonly key: string; readonly label?: string }[]
  readonly otherChange?: boolean
}

/** One list for each stroke: the x and the y of each point in turn. */
export type Strokes = readonly (readonly number[])[]

/** The box and the limits of the contract (SignatureStrokes in openapi.yaml). */
const WIDTH = 600
const HEIGHT = 200
const MAX_STROKES = 64
const MAX_POINTS = 1200

const SVG = 'http://www.w3.org/2000/svg'

/** A place to sign: the element, the mark it holds now, and a way to put a mark back. */
export interface SignaturePad {
  readonly element: HTMLElement
  readonly mark: () => JsonValue | undefined
  readonly set: (mark: unknown) => void
}

/** A field that a person signs: draw or type, clear and do it again. */
export function signaturePad(options: {
  readonly field: string
  readonly statement?: string
  readonly held?: SignatureView
  readonly names?: Readonly<Record<string, string>>
}): SignaturePad {
  const { field, statement } = options
  let mode: 'drawn' | 'typed' = globalThis.matchMedia?.('(pointer: coarse)').matches
    ? 'drawn'
    : 'typed'
  const strokes: number[][] = []
  const paths: SVGPathElement[] = []
  const note = h('p', { class: 'hint', role: 'status' })

  const surface = drawing([])
  surface.classList.add('signature-surface')
  surface.setAttribute('aria-label', 'Draw your signature here, or type your name instead')
  const clear = button({
    label: 'Clear',
    kind: 'quiet',
    dataset: { signatureClear: field },
    onClick: () => {
      strokes.length = 0
      for (const path of paths.splice(0)) path.remove()
      refresh()
    },
  })
  const undo = button({
    label: 'Undo last line',
    icon: 'undo',
    iconOnly: true,
    kind: 'quiet',
    dataset: { signatureUndo: field },
    onClick: () => {
      strokes.pop()
      paths.pop()?.remove()
      refresh()
    },
  })
  const input = h('input', {
    type: 'text',
    class: 'signature-name',
    maxLength: 120,
    autocomplete: 'name',
    placeholder: 'Your full name',
    dataset: { signatureName: field },
    aria: { label: 'Type your full name to sign' },
  })
  const draw = h('div', { class: 'signature-draw' }, surface)
  const tools = h('span', { class: 'signature-tools' }, undo, clear)
  const type = h('div', { class: 'signature-type' }, input)
  const modes = (['drawn', 'typed'] as const).map((each) =>
    button({
      label: each === 'drawn' ? 'Draw' : 'Type',
      dataset: { signatureMode: each },
      onClick: () => {
        mode = each
        refresh()
        if (each === 'typed') input.focus()
      },
    })
  )
  const refresh = (): void => {
    draw.hidden = mode !== 'drawn'
    type.hidden = mode !== 'typed'
    tools.hidden = draw.hidden
    clear.disabled = undo.disabled = strokes.length === 0
    surface.classList.toggle('signed', strokes.length > 0)
    for (const [index, each] of modes.entries()) {
      each.setAttribute('aria-pressed', String((index === 0 ? 'drawn' : 'typed') === mode))
    }
    note.textContent = 'Your signature is recorded when you send this step.'
    unsent()
  }

  // A live change must not take a signature away before it is sent: the page
  // reads again when nothing is unsent (whenIdle).
  const unsent = (): void => {
    const had = element.dataset.unsent !== undefined
    if (mark() === undefined) delete element.dataset.unsent
    else element.dataset.unsent = ''
    if (had && element.dataset.unsent === undefined) element.dispatchEvent(new Event('unsent'))
  }

  // One finger, pen or mouse draws; a second finger changes nothing. The
  // surface takes no touch gesture, so the page does not scroll under it.
  let pointer: number | undefined
  let raw: number[] = []
  const add = (event: PointerEvent): void => {
    const rect = surface.getBoundingClientRect()
    const [x, y] = toBox(event.clientX, event.clientY, rect)
    const last = raw.length
    if (last > 1 && Math.hypot(x - raw[last - 2], y - raw[last - 1]) < 1.5) return
    raw.push(x, y)
  }
  surface.addEventListener('pointerdown', (event) => {
    if (pointer !== undefined || event.button !== 0) return
    event.preventDefault()
    const used = strokes.reduce((sum, stroke) => sum + stroke.length / 2, 0)
    if (strokes.length >= MAX_STROKES || used >= MAX_POINTS - 2) {
      note.textContent = 'That is all a signature can hold. Clear it to start again.'
      return
    }
    pointer = event.pointerId
    surface.setPointerCapture(event.pointerId)
    raw = []
    add(event)
    const path = document.createElementNS(SVG, 'path')
    surface.appendChild(path)
    paths.push(path)
  })
  surface.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer) return
    const moves = event.getCoalescedEvents?.() ?? []
    for (const move of moves.length > 0 ? moves : [event]) add(move)
    paths.at(-1)?.setAttribute('d', pathOf(raw))
  })
  const end = (event: PointerEvent): void => {
    if (event.pointerId !== pointer) return
    pointer = undefined
    const used = strokes.reduce((sum, stroke) => sum + stroke.length / 2, 0)
    const stroke = simplify(raw).slice(0, (MAX_POINTS - used) * 2)
    if (stroke.length < 4) {
      paths.pop()?.remove()
      return
    }
    strokes.push(stroke)
    paths.at(-1)?.setAttribute('d', pathOf(stroke))
    refresh()
  }
  surface.addEventListener('pointerup', end)
  surface.addEventListener('pointercancel', end)

  const { held } = options
  const element = h(
    'div',
    { class: 'signature-pad', dataset: { signatureField: field } },
    held !== undefined
      ? h('p', null, 'Sign again if you still stand by it.')
      : statement === undefined
        ? null
        : h('p', { class: 'signature-statement' }, statement),
    h('div', { class: 'signature-modes', role: 'group' }, modes, tools),
    draw,
    type,
    note
  )
  // A mark is no saved edit: the form's own listeners would say it is (I15).
  for (const name of ['input', 'change']) {
    element.addEventListener(name, (event) => {
      event.stopPropagation()
      unsent()
    })
  }
  const mark = (): JsonValue | undefined => {
    if (mode === 'drawn')
      return strokes.length === 0 ? undefined : { drawn: strokes.map((stroke) => [...stroke]) }
    const name = input.value.trim()
    return name === '' ? undefined : { typed: name }
  }
  // A mark that the page carries over to its next paint.
  const set = (value: unknown): void => {
    const carried = (value ?? {}) as { readonly typed?: string; readonly drawn?: Strokes }
    if (carried.typed !== undefined) {
      mode = 'typed'
      input.value = carried.typed
    } else if (carried.drawn !== undefined) {
      mode = 'drawn'
      strokes.length = 0
      for (const path of paths.splice(0)) path.remove()
      for (const stroke of carried.drawn) {
        const path = document.createElementNS(SVG, 'path')
        path.setAttribute('d', pathOf(stroke))
        surface.appendChild(path)
        paths.push(path)
        strokes.push([...stroke])
      }
    }
    refresh()
  }
  refresh()
  if (held === undefined) return { element, mark, set }

  // An earlier signature stays in view. One that still holds is enough.
  const holds = held.state === 'valid'
  element.hidden = holds
  const again = button({
    label: 'Sign again',
    dataset: { signatureAgain: field },
    onClick: () => {
      element.hidden = false
      again.hidden = true
    },
  })
  again.hidden = !holds
  return {
    set: (value) => {
      set(value)
      element.hidden = holds && mark() === undefined
      again.hidden = !element.hidden
    },
    element: h('div', null, signature(held, options.names), again, element),
    mark,
  }
}

/** One signature to read: the mark, who, when, what it means and what the check says. */
export function signature(
  view: SignatureView,
  names: Readonly<Record<string, string>> = {}
): HTMLElement {
  const valid = view.state === 'valid'
  const signer = names[view.signer] ?? view.signer
  const at = new Date(view.at)
  return h(
    'figure',
    { class: 'signature', dataset: { signature: view.field, signatureState: view.state } },
    view.strokes === undefined
      ? h('p', { class: 'signature-name' }, view.name ?? '')
      : labelled(drawing(view.strokes), `The signature that ${signer} drew`),
    h(
      'figcaption',
      null,
      h('span', { class: 'signature-statement' }, view.statement),
      h(
        'span',
        null,
        h('strong', null, signer),
        ', ',
        h(
          'time',
          { dateTime: at.toISOString() },
          at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
        )
      ),
      h(
        'span',
        { class: `signature-state ${valid ? 'good' : 'warn'}` },
        icon(valid ? 'check' : 'alert'),
        h('span', null, checkWords(view))
      ),
      view.hash === undefined
        ? null
        : h('code', { class: 'small muted', title: view.hash }, `SHA-256 ${view.hash.slice(0, 12)}`)
    )
  )
}

/** What the check found, in words. */
export function checkWords(view: SignatureView): string {
  if (view.state === 'valid') return 'Nothing changed since'
  const names: string[] = view.changed.map((field) => field.label ?? field.key)
  if (view.otherChange === true) {
    names.push(names.length === 0 ? 'something you cannot see here' : 'more')
  }
  return `Changed after signing: ${names.join(', ')}`
}

/** The signatures of a step that is over, for its sheet. */
export function signaturesOf(
  view: { readonly signatures?: readonly SignatureView[] },
  step: string,
  names: Readonly<Record<string, string>>
): Child[] {
  return (view.signatures ?? [])
    .filter((entry) => entry.step === step)
    .map((entry) => signature(entry, names))
}

/** A point of the page as whole numbers in the box, kept inside it. */
export function toBox(
  x: number,
  y: number,
  rect: {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
  }
): readonly [number, number] {
  const scale = (at: number, size: number, box: number): number =>
    Math.min(box, Math.max(0, Math.round((at / (size || 1)) * box)))
  return [scale(x - rect.left, rect.width, WIDTH), scale(y - rect.top, rect.height, HEIGHT)]
}

/**
 * Drop the points that a straight line between their neighbours passes within
 * `tolerance` units (Ramer, Douglas and Peucker), so a drawing stays small.
 */
export function simplify(stroke: readonly number[], tolerance = 0.8): number[] {
  const count = stroke.length / 2
  if (count < 3) return [...stroke]
  const keep = new Set([0, count - 1])
  const parts: [number, number][] = [[0, count - 1]]
  for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
    const [from, to] = part
    const [ax, ay, bx, by] = [
      stroke[from * 2],
      stroke[from * 2 + 1],
      stroke[to * 2],
      stroke[to * 2 + 1],
    ]
    const length = Math.hypot(bx - ax, by - ay)
    let far = tolerance
    let at = -1
    for (let index = from + 1; index < to; index += 1) {
      const [x, y] = [stroke[index * 2], stroke[index * 2 + 1]]
      const distance =
        length === 0
          ? Math.hypot(x - ax, y - ay)
          : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length
      if (distance > far) {
        far = distance
        at = index
      }
    }
    if (at < 0) continue
    keep.add(at)
    parts.push([from, at], [at, to])
  }
  return [...keep]
    .sort((a, b) => a - b)
    .flatMap((index) => [stroke[index * 2], stroke[index * 2 + 1]])
}

/** The path data of one stroke: a curve through the middle of each pair of points. */
export function pathOf(stroke: readonly number[]): string {
  const numbers = stroke.map(Number)
  const count = Math.floor(numbers.length / 2)
  if (count === 0) return ''
  let path = `M${numbers[0]} ${numbers[1]}`
  for (let index = 1; index < count - 1; index += 1) {
    const [x, y] = [numbers[index * 2], numbers[index * 2 + 1]]
    const middle = [(x + numbers[index * 2 + 2]) / 2, (y + numbers[index * 2 + 3]) / 2]
    path += `Q${x} ${y} ${middle[0]} ${middle[1]}`
  }
  return `${path}L${numbers[count * 2 - 2]} ${numbers[count * 2 - 1]}`
}

function drawing(strokes: Strokes): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', `0 0 ${WIDTH} ${HEIGHT}`)
  svg.setAttribute('class', 'signature-drawing')
  svg.setAttribute('role', 'img')
  for (const stroke of strokes) {
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('d', pathOf(stroke))
    svg.appendChild(path)
  }
  return svg
}

function labelled(svg: SVGSVGElement, label: string): SVGSVGElement {
  svg.setAttribute('aria-label', label)
  return svg
}
