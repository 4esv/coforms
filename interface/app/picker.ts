// Issue #290, AS-6, ID-4: choose a person by name. The control is a combobox:
// it lists who matches while the reader types, and gives back an id. A
// directory id typed in full works too, for a person the page cannot list.

import { avatar, h, type Person } from './ui.js'

/** A person as a list shows one: the title tells two people of one name apart. */
export type Listed = Person & { readonly title?: string; readonly email?: string }

const SHOWN = 8

/** Who matches some typed text: a name that starts with it first, then any word, title or address. */
export function matching(people: readonly Listed[], text: string): readonly Listed[] {
  const wanted = text.trim().toLowerCase()
  if (wanted === '') return people
  const rank = (person: Listed): number => {
    const name = person.displayName.toLowerCase()
    if (name.startsWith(wanted)) return 0
    if (name.split(/\s+/).some((word) => word.startsWith(wanted))) return 1
    const rest = `${name} ${person.title ?? ''} ${person.email ?? ''}`.toLowerCase()
    return rest.includes(wanted) ? 2 : 3
  }
  return people
    .map((person) => ({ person, at: rank(person) }))
    .filter((entry) => entry.at < 3)
    .sort((one, other) => one.at - other.at)
    .map((entry) => entry.person)
}

let count = 0

export interface Picker {
  readonly element: HTMLElement
  readonly input: HTMLInputElement
  /** The id of the person whose name is typed, or the text when it names nobody listed. */
  readonly value: () => string
}

/** A text field that finds a person. Choosing one calls `onPick` at once. */
export function personPicker(options: {
  readonly people: readonly Listed[]
  readonly label: string
  readonly dataset?: Readonly<Record<string, string | undefined>>
  readonly onPick: (person: Listed) => void
}): Picker {
  const { people } = options
  count += 1
  const listId = `people-${count}`
  let found: readonly Listed[] = []
  let active = -1

  const input = h('input', {
    type: 'text',
    role: 'combobox',
    placeholder: people.length === 0 ? 'Directory id' : 'Name',
    autocomplete: 'off',
    aria: {
      label: options.label,
      expanded: 'false',
      controls: listId,
      autocomplete: 'list',
    },
    dataset: options.dataset ?? {},
  })
  const list = h('ul', { class: 'picker-list', id: listId, role: 'listbox', hidden: true })

  const close = (): void => {
    list.hidden = true
    active = -1
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }
  const pick = (person: Listed): void => {
    input.value = ''
    close()
    options.onPick(person)
  }
  const paint = (): void => {
    list.replaceChildren(
      ...found.map((person, index) =>
        h(
          'li',
          {
            id: `${listId}-${index}`,
            role: 'option',
            aria: { selected: index === active ? 'true' : 'false' },
            dataset: { pick: person.id },
            // The press must not take the focus first, or the list would close under it.
            onPointerdown: (event) => event.preventDefault(),
            onClick: () => pick(person),
          },
          avatar(person),
          h('span', null, person.displayName),
          person.title === undefined ? null : h('span', { class: 'muted small' }, person.title)
        )
      )
    )
    if (active === -1) input.removeAttribute('aria-activedescendant')
    else {
      input.setAttribute('aria-activedescendant', `${listId}-${active}`)
      list.children[active]?.scrollIntoView({ block: 'nearest' })
    }
  }
  const open = (): void => {
    found = matching(people, input.value).slice(0, SHOWN)
    active = -1
    list.hidden = found.length === 0
    input.setAttribute('aria-expanded', String(!list.hidden))
    paint()
  }

  input.addEventListener('focus', open)
  input.addEventListener('input', open)
  input.addEventListener('blur', close)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault()
      close()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (list.hidden) open()
      if (found.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      active =
        (active + step + found.length + (active === -1 && step === -1 ? 1 : 0)) % found.length
      paint()
    } else if (event.key === 'Enter') {
      const chosen = found[active]
      if (chosen === undefined || list.hidden) return
      event.preventDefault()
      pick(chosen)
    }
  })

  return {
    element: h('span', { class: 'picker' }, input, list),
    input,
    value: () => {
      const text = input.value.trim()
      const named = people.filter(
        (person) => person.displayName.toLowerCase() === text.toLowerCase()
      )
      const [only] = named.length === 1 ? named : []
      // One match for part of a name is who the reader means.
      const matches = text === '' ? [] : matching(people, text)
      return only?.id ?? (matches.length === 1 ? matches[0]?.id : undefined) ?? text
    },
  }
}
