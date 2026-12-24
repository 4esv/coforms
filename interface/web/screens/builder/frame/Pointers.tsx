// RT-2, A5: the pointers of the other people, over the element that each of
// them points at, whatever the size of this screen. Nothing is stored (I8).

import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { Pointer, Position } from '../../../../app/realtime.js'
import { useBuilder, usePointers } from '../state/builder.js'
import css from './frame.module.css'

export function Pointers(): ReactNode {
  const { people, point } = useBuilder()
  const [held, setHeld] = useState<ReadonlyMap<string, Pointer>>(new Map())
  const [, move] = useState(0)
  const layer = useRef<HTMLDivElement>(null)
  usePointers((pointer) =>
    setHeld((before) => {
      const next = new Map(before)
      if (pointer.at === undefined) next.delete(pointer.person.id)
      else next.set(pointer.person.id, pointer)
      return next
    })
  )
  useEffect(() => {
    const root = layer.current?.parentElement
    if (!root) return
    const send = (event: PointerEvent): void => {
      if (event.pointerType === 'mouse') point(positionOf(event, root))
    }
    const leave = (): void => point()
    const again = (): void => move((count) => count + 1)
    root.addEventListener('pointermove', send)
    root.addEventListener('pointerleave', leave)
    window.addEventListener('scroll', again, { passive: true, capture: true })
    window.addEventListener('resize', again)
    return () => {
      root.removeEventListener('pointermove', send)
      root.removeEventListener('pointerleave', leave)
      window.removeEventListener('scroll', again, { capture: true })
      window.removeEventListener('resize', again)
    }
  }, [point])
  const here = new Set(people.map((person) => person.id))
  return (
    <div ref={layer} className={css.pointers} aria-hidden="true">
      {[...held.values()].map((pointer) => {
        const target = here.has(pointer.person.id)
          ? document.querySelector(`[data-builder] [data-place="${CSS.escape(pointer.at ?? '')}"]`)
          : null
        const box = target?.getBoundingClientRect()
        if (box === undefined || box.width === 0) return null
        const x = box.left + (pointer.x ?? 0) * box.width
        const y = box.top + (pointer.y ?? 0) * box.height
        return (
          <div
            key={pointer.person.id}
            className={css.pointer}
            data-pointer={pointer.person.id}
            style={{ transform: `translate(${x}px, ${y}px)` }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M1.5 1.5 12.5 6 7.8 7.8 6 12.5z" fill="currentColor" />
            </svg>
            <span>{pointer.person.displayName}</span>
          </div>
        )
      })}
    </div>
  )
}

/** A pointer as a position inside the closest place that every screen shows. */
function positionOf(event: PointerEvent, root: HTMLElement): Position | undefined {
  const from = event.target instanceof Element ? event.target : null
  // The inspector shows each person their own settings, so a point in it says nothing.
  if (from === null || from.closest('[data-panel]') !== null) return undefined
  const target = from.closest('[data-place]')
  if (!(target instanceof HTMLElement) || !root.contains(target)) return undefined
  const box = target.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return undefined
  const inside = (at: number): number => Math.round(Math.min(1, Math.max(0, at)) * 1000) / 1000
  return {
    at: target.dataset.place ?? '',
    x: inside((event.clientX - box.left) / box.width),
    y: inside((event.clientY - box.top) / box.height),
  }
}
