// Issue #294, RT-2, A5: the other people in the builder. Their avatars in the
// bar lead to where they are; the control they are in carries their colour;
// on a wide screen their pointer shows, placed inside the same element on
// every screen size. Nothing here is stored (I8).

import type { Pointer, Position, Realtime } from '../realtime.js'
import { avatar, type Child } from '../ui.js'
import { el } from './dom.js'
import { avatarTint, type Builder, partsOf, placeName } from './state.js'

/** The people here, except the one who looks. A press goes to a person and stays with them. */
export function renderPeople(builder: Builder): HTMLElement {
  const { people } = builder
  const followed = people.find((person) => person.id === builder.following)
  return el(
    'div',
    {
      class: 'b-people',
      key: 'people',
      hidden: people.length === 0,
      dataset: { presence: '' },
      role: 'group',
      aria: { label: 'Also here' },
    },
    people.map((person): Child => {
      const place = person.where ?? ''
      const at = place === '' ? '' : `, at ${placeName(builder, place)}`
      const following = person.id === builder.following
      return el(
        'button',
        {
          type: 'button',
          class: `b-person peer-${avatarTint(person.id)}${following ? ' is-followed' : ''}`,
          key: person.id,
          title: following
            ? `Stop following ${person.displayName}`
            : `${person.displayName}${at}. Go there and follow.`,
          dataset: { person: person.id, where: person.where },
          aria: { pressed: following },
          onClick: () => follow(builder, following ? undefined : person.id),
        },
        avatar(person),
        el('span', { class: 'b-person-name' }, person.displayName)
      )
    }),
    el(
      'span',
      {
        class: `b-people-line small muted${followed === undefined ? ' b-narrow' : ''}`,
        key: 'line',
        dataset: { following: followed?.id },
      },
      followed !== undefined
        ? `Following ${followed.displayName}`
        : people.length === 1 && people[0]?.where !== undefined
          ? `${people[0].displayName} is at “${placeName(builder, people[0].where)}”`
          : ''
    )
  )
}

/** Keep this screen where a person is, until one's own next edit or choice. */
export function follow(builder: Builder, id: string | undefined): void {
  builder.following = id
  const place = builder.people.find((person) => person.id === id)?.where
  if (place === undefined) builder.render()
  else goTo(builder, place)
}

/** Show the step and the field that a place names. */
export function goTo(builder: Builder, place: string): void {
  const { step, field } = partsOf(place)
  const { following } = builder
  if (step === undefined || !builder.model.steps.some((entry) => entry.key === step)) return
  builder.select(step, field, field === undefined ? 'step' : 'field')
  builder.sheet = false
  // The move itself is not a choice of this person.
  builder.following = following
  builder.render()
  const selector =
    field === undefined
      ? `[data-sheet="${CSS.escape(step)}"]`
      : `[data-place="${CSS.escape(`step:${step}/field:${field}`)}"]`
  builder.root
    .querySelector(selector)
    ?.scrollIntoView?.({ block: field === undefined ? 'nearest' : 'center', behavior: 'smooth' })
}

/** Outline the exact control that each person is in, after a render. */
export function outline(builder: Builder): void {
  for (const held of builder.root.querySelectorAll('[data-peer]')) held.removeAttribute('data-peer')
  for (const person of builder.people) {
    if (person.where === undefined) continue
    builder.root
      .querySelector(`[data-field="${CSS.escape(person.where)}"]`)
      ?.setAttribute('data-peer', avatarTint(person.id))
  }
}

export type Pointers = {
  readonly show: (pointer: Pointer) => void
  /** Put every pointer where its element is now. */
  readonly place: () => void
  /** Forget the pointers of the people who left. */
  readonly keep: (ids: ReadonlySet<string>) => void
  readonly close: () => void
}

/** Show the pointers of the others over the builder, and send one's own. */
export function followPointers(root: HTMLElement, channel: Realtime): Pointers {
  const layer = el('div', { class: 'b-pointers', aria: { hidden: 'true' } })
  root.after(layer)
  const held = new Map<string, { readonly pointer: Pointer; readonly mark: HTMLElement }>()
  const place = (): void => {
    for (const { pointer, mark } of held.values()) {
      const target =
        pointer.at === undefined
          ? null
          : root.querySelector(`[data-place="${CSS.escape(pointer.at)}"]`)
      const box = target?.getBoundingClientRect()
      mark.hidden = box === undefined
      if (box === undefined) continue
      const x = box.left + (pointer.x ?? 0) * box.width
      const y = box.top + (pointer.y ?? 0) * box.height
      mark.style.transform = `translate(${x}px, ${y}px)`
    }
  }
  const send = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return
    channel.pointer(positionOf(event, root))
  }
  const leave = (): void => channel.pointer()
  root.addEventListener('pointermove', send)
  root.addEventListener('pointerleave', leave)
  window.addEventListener('scroll', place, { passive: true, capture: true })
  window.addEventListener('resize', place)
  return {
    show: (pointer) => {
      const { person } = pointer
      if (pointer.at === undefined) {
        held.get(person.id)?.mark.remove()
        held.delete(person.id)
        return
      }
      const mark =
        held.get(person.id)?.mark ??
        el(
          'div',
          {
            class: `b-pointer peer-${avatarTint(person.id)}`,
            dataset: { pointer: person.id },
          },
          el('span', { class: 'b-pointer-name' }, person.displayName)
        )
      if (!mark.isConnected) layer.appendChild(mark)
      held.set(person.id, { pointer, mark })
      place()
    },
    place,
    keep: (ids) => {
      for (const [id, { mark }] of held) {
        if (ids.has(id)) continue
        mark.remove()
        held.delete(id)
      }
    },
    close: () => {
      root.removeEventListener('pointermove', send)
      root.removeEventListener('pointerleave', leave)
      window.removeEventListener('scroll', place, { capture: true })
      window.removeEventListener('resize', place)
      layer.remove()
    },
  }
}

/** A pointer event as a position inside the closest element that every screen shows. */
export function positionOf(event: MouseEvent, root: HTMLElement): Position | undefined {
  const target = event.target instanceof Element ? event.target.closest('[data-place]') : null
  // The side panel shows each person their own settings, so a point in it says nothing.
  if (!(target instanceof HTMLElement) || !root.contains(target)) return undefined
  if (event.target instanceof Element && event.target.closest('[data-panel]') !== null)
    return undefined
  const box = target.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return undefined
  const inside = (at: number): number => Math.round(Math.min(1, Math.max(0, at)) * 1000) / 1000
  return {
    at: target.dataset.place ?? '',
    x: inside((event.clientX - box.left) / box.width),
    y: inside((event.clientY - box.top) / box.height),
  }
}
