// What the command menu offers, without its look: which items match, in which
// order, and which part of a label the search met. Pure.

import type { Shortcut } from '../lib/shortcuts.js'

/** Whether a text holds every word of the search. */
export const holds = (text: string, query: string): boolean =>
  query
    .toLowerCase()
    .split(/\s+/)
    .every((part) => text.toLowerCase().includes(part))

/** The label in parts, so that the ones that the search met can stand out. */
export function marked(
  label: string,
  query: string
): readonly { readonly at: number; readonly text: string; readonly hit: boolean }[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
  const low = label.toLowerCase()
  const parts: { at: number; text: string; hit: boolean }[] = []
  let at = 0
  while (at < label.length) {
    const word = words
      .filter((candidate) => low.startsWith(candidate, at))
      .sort((a, b) => b.length - a.length)[0]
    const hit = word !== undefined
    const text = hit ? label.slice(at, at + word.length) : (label[at] ?? '')
    const last = parts.at(-1)
    if (last !== undefined && !last.hit && !hit) last.text += text
    else parts.push({ at, text, hit })
    at += text.length
  }
  return parts
}

/** The keys that move in a list say nothing in a menu. */
const MOVES = new Set(['j', 'k', 'e', 'x', 'Enter', 'Escape', ' ', '/'])
const EVERYWHERE = 'Everywhere'
/** The decision first, in the order of its buttons. */
const FIRST = ['a', 'r', 'x', 'c', 'u']
const rank = ({ keys }: Shortcut): number =>
  FIRST.includes(keys) ? FIRST.indexOf(keys) : FIRST.length

/** What the page that shows can do now: its shortcuts, without the ones that only move. */
export const actionsOf = (shortcuts: readonly Shortcut[]): readonly Shortcut[] =>
  shortcuts
    .filter(
      (shortcut) =>
        shortcut.group !== EVERYWHERE &&
        !(shortcut.group !== undefined && MOVES.has(shortcut.keys)) &&
        !['Enter', 'Escape', '/', 'j', 'k'].includes(shortcut.keys)
    )
    .sort((a, b) => rank(a) - rank(b))

/** Keep the newest of what somebody opened, each once. */
export const remember = (held: readonly string[], id: string, most = 6): readonly string[] => [
  id,
  ...held.filter((other) => other !== id).slice(0, most - 1),
]
