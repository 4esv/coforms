// Issue #294: moving a step or a field by its handle, with a mouse, a pen or a
// thumb. The row stays where it is while it is dragged; a line shows where it
// will land. The up and down buttons and the arrow keys do the same without
// a drag.

export type Drag = {
  /** The rows in order; `data-name` names each one. */
  readonly rows: () => readonly HTMLElement[]
  readonly axis: 'x' | 'y'
  /** Put `key` before `before`, or at the end when it is undefined. */
  readonly onDrop: (key: string, before: string | undefined) => void
}

/** Start a drag from the pointer press on a handle inside a row. */
export function startDrag(event: PointerEvent, drag: Drag): void {
  const handle = event.currentTarget
  if (!(handle instanceof HTMLElement) || event.button !== 0) return
  const row = drag.rows().find((entry) => entry.contains(handle))
  if (row === undefined) return
  event.preventDefault()
  handle.setPointerCapture?.(event.pointerId)
  row.classList.add('is-dragged')
  let before: HTMLElement | undefined
  let moved = false
  const mark = (target: HTMLElement | undefined, end: HTMLElement | undefined): void => {
    for (const entry of drag.rows()) {
      entry.classList.toggle('drop-before', entry === target)
      entry.classList.toggle('drop-after', target === undefined && entry === end)
    }
  }
  const move = (next: PointerEvent): void => {
    const at = drag.axis === 'x' ? next.clientX : next.clientY
    moved ||= Math.abs(at - (drag.axis === 'x' ? event.clientX : event.clientY)) > 4
    if (!moved) return
    const others = drag.rows().filter((entry) => entry !== row)
    before = others.find((entry) => {
      const box = entry.getBoundingClientRect()
      return at < (drag.axis === 'x' ? box.left + box.width / 2 : box.top + box.height / 2)
    })
    mark(before, others.at(-1))
    // Near the edge of the screen the page follows.
    if (drag.axis === 'y') {
      if (next.clientY < 90) window.scrollBy(0, -12)
      else if (next.clientY > window.innerHeight - 90) window.scrollBy(0, 12)
    }
  }
  const stop = (dropped: boolean): void => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    handle.removeEventListener('pointercancel', cancel)
    row.classList.remove('is-dragged')
    for (const entry of drag.rows()) entry.classList.remove('drop-before', 'drop-after')
    if (dropped && moved) drag.onDrop(row.dataset.name ?? '', before?.dataset.name)
  }
  const up = (): void => stop(true)
  const cancel = (): void => stop(false)
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
  handle.addEventListener('pointercancel', cancel)
}
