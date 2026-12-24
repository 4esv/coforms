// Issue #260, RT-2: the people also on this page, without the reader.

import type { Present } from './realtime.js'
import { avatarStack, h } from './ui.js'

export function presenceLine(): HTMLElement {
  return h('p', { class: 'presence', hidden: true, dataset: { presence: '' } })
}

export function showPresence(line: HTMLElement, people: readonly Present[], actor: string): void {
  const others = people.filter((person) => person.id !== actor)
  line.hidden = others.length === 0
  if (others.length === 0) {
    line.replaceChildren()
    return
  }
  const words = others.map(
    (person) => `${person.displayName}${person.where === undefined ? '' : ` (${person.where})`}`
  )
  line.replaceChildren(avatarStack(others), h('span', null, `Also here: ${words.join(', ')}`))
}
