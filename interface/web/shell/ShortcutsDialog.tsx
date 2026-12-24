// Every shortcut that works on the page now, from the components that hold
// them, so the list cannot promise a key that does nothing. The page comes
// first, then what works everywhere.

import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Kbd } from '@astryxdesign/core/Kbd'
import { Link } from '@astryxdesign/core/Link'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useState } from 'react'
import { to } from '../lib/addresses.js'
import { type Shortcut, useLetters, useShortcutList } from '../lib/shortcuts.js'
import css from './shell.module.css'

const NAMES: Readonly<Record<string, string>> = { ' ': 'space', '?': '?', '/': '/' }
const LAST = 'Everywhere'

/** The groups of the page first, the ones of the shell last, each key once. */
export function shortcutGroups(
  list: readonly Shortcut[],
  wanted: string
): readonly (readonly [string, readonly Shortcut[]])[] {
  const groups = new Map<string, Shortcut[]>()
  const text = wanted.trim().toLowerCase()
  for (const entry of list) {
    const name = entry.group ?? 'This page'
    const group = groups.get(name) ?? []
    // Two parts of a page may hold one key for one thing.
    if (group.some((held) => held.keys === entry.keys && held.label === entry.label)) continue
    if (text !== '' && !`${entry.label} ${entry.keys} ${name}`.toLowerCase().includes(text)) {
      continue
    }
    groups.set(name, [...group, entry])
  }
  return [...groups].sort(([a], [b]) => Number(a === LAST) - Number(b === LAST))
}

export function ShortcutsDialog(props: {
  readonly open: boolean
  readonly onClose: () => void
}): ReactNode {
  const list = useShortcutList()
  const [letters] = useLetters()
  const [wanted, setWanted] = useState('')
  if (!props.open) return null
  const close = (): void => {
    setWanted('')
    props.onClose()
  }
  const works = letters ? list : list.filter((entry) => !/^\S( \S)?$/.test(entry.keys))
  const groups = shortcutGroups(works, wanted)
  return (
    <Dialog isOpen onOpenChange={(open) => !open && close()} width={720} padding={5}>
      <DialogHeader title="Keyboard shortcuts" onOpenChange={(open) => !open && close()} />
      <div className={css.keysHead}>
        <TextInput
          type="search"
          label="Find a shortcut"
          isLabelHidden
          placeholder="Find a shortcut"
          size="sm"
          startIcon="search"
          hasClear
          value={wanted}
          onChange={setWanted}
          width="100%"
        />
        {letters ? null : (
          <p>
            Single-letter shortcuts are off.{' '}
            <Link href={to.preferences('appearance')} onClick={close}>
              Change this in Preferences
            </Link>
          </p>
        )}
      </div>
      <div className={css.keys}>
        {groups.length === 0 ? <p>{`No shortcut for “${wanted.trim()}” on this page`}</p> : null}
        {groups.map(([name, entries]) => (
          <section key={name}>
            <h3>{name}</h3>
            <dl>
              {entries.map((entry) => (
                <div key={`${entry.keys}/${entry.label}`}>
                  <dt>{entry.label}</dt>
                  <dd>
                    {(entry.keys === ' ' ? [' '] : entry.keys.split(' ')).map((key, at) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: "g g" has one key twice
                      <Kbd key={at} keys={NAMES[key] ?? key} />
                    ))}
                  </dd>
                </div>
              ))}
              {name === LAST && wanted === '' ? (
                <div>
                  <dt>Close what is open</dt>
                  <dd>
                    <Kbd keys="escape" />
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>
        ))}
      </div>
      <p className={css.quiet}>
        These work on the page behind this window. Other pages add their own.
      </p>
    </Dialog>
  )
}
