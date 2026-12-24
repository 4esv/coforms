// FM-1: the seventeen controls in the words of the builder, in the groups that
// the palette and the menus show.

import type { ComponentType, SVGProps } from 'react'
import type { BuilderControl } from '../../../../app/builder/model.js'
import { CONTROL_ICONS } from './icons.js'

export interface ControlInfo {
  readonly control: BuilderControl
  readonly name: string
  /** When to use it, in one line. */
  readonly note: string
  readonly group: string
  readonly icon: ComponentType<SVGProps<SVGSVGElement>>
  /** Other words that find it. */
  readonly keywords: string
}

const LIST: readonly (readonly [BuilderControl, string, string, string, string])[] = [
  ['text', 'Short text', 'A name, a title, one line', 'Text', 'string single line input'],
  ['long-text', 'Long text', 'A reason or a description', 'Text', 'paragraph textarea multiline'],
  ['email', 'Email', 'An address that is checked', 'Text', 'mail address'],
  ['phone', 'Phone', 'A telephone number', 'Text', 'telephone mobile'],
  ['number', 'Number', 'A quantity', 'Numbers and dates', 'integer quantity count'],
  ['money', 'Amount', 'Money with two decimals', 'Numbers and dates', 'money price cost currency'],
  ['date', 'Date', 'A day from a calendar', 'Numbers and dates', 'day calendar'],
  ['select', 'Dropdown', 'One option of a list', 'Choices', 'select one from a list'],
  ['multi-select', 'Multi-select', 'Several options of a list', 'Choices', 'multiple several tags'],
  ['radio', 'Radio buttons', 'One option, all of them visible', 'Choices', 'radio single choice'],
  ['yes-no', 'Yes or no', 'A question with two answers', 'Choices', 'toggle switch'],
  ['checkbox', 'Checkbox', 'A statement to confirm', 'Choices', 'tick agree consent'],
  ['user', 'Person', 'Someone of the organization', 'People and files', 'user employee manager'],
  ['file', 'File', 'One document to attach', 'People and files', 'attachment upload document'],
  ['signature', 'Signature', 'Signed with a name and a time', 'People and files', 'sign'],
  ['repeating', 'Repeating rows', 'Line items, one row each', 'Structure', 'table list items'],
  ['static', 'Text to read', 'An instruction, asks nothing', 'Structure', 'static note help'],
]

export const CONTROLS: readonly ControlInfo[] = LIST.map(
  ([control, name, note, group, keywords]) => ({
    control,
    name,
    note,
    group,
    keywords,
    icon: CONTROL_ICONS[control],
  })
)

export const CONTROL_NAMES = Object.fromEntries(
  CONTROLS.map((entry) => [entry.control, entry.name])
) as Readonly<Record<BuilderControl, string>>

/** The controls that a search finds, in their groups. */
export function findControls(
  query: string
): readonly { readonly group: string; readonly controls: readonly ControlInfo[] }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length > 0) {
    // The name before the other words, so that Enter adds what the person wrote.
    const rank = (entry: ControlInfo): number => {
      const name = entry.name.toLowerCase()
      if (name.startsWith(words.join(' '))) return 0
      if (words.every((word) => name.includes(word))) return 1
      return words.every((word) => `${name} ${entry.keywords}`.includes(word)) ? 2 : 3
    }
    const controls = CONTROLS.filter((entry) => rank(entry) < 3).sort(
      (one, two) => rank(one) - rank(two)
    )
    return controls.length === 0 ? [] : [{ group: 'Matches', controls }]
  }
  const found = CONTROLS
  return [...new Set(found.map((entry) => entry.group))].map((group) => ({
    group,
    controls: found.filter((entry) => entry.group === group),
  }))
}
