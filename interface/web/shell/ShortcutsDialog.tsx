// Every shortcut that works on the page now, from the components that hold them.

import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Kbd } from '@astryxdesign/core/Kbd'
import type { ReactNode } from 'react'
import { type Shortcut, useShortcutList } from '../lib/shortcuts.js'
import css from './shell.module.css'

const NAMES: Readonly<Record<string, string>> = { ' ': 'space', '?': '?', '/': '/' }

export function ShortcutsDialog(props: {
  readonly open: boolean
  readonly onClose: () => void
}): ReactNode {
  const list = useShortcutList()
  if (!props.open) return null
  const groups = new Map<string, Shortcut[]>()
  for (const entry of list) {
    const group = entry.group ?? 'This page'
    groups.set(group, [...(groups.get(group) ?? []), entry])
  }
  return (
    <Dialog isOpen onOpenChange={(open) => !open && props.onClose()} width={640} padding={5}>
      <DialogHeader title="Keyboard shortcuts" onOpenChange={(open) => !open && props.onClose()} />
      <div className={css.keys}>
        {[...groups].map(([name, entries]) => (
          <section key={name}>
            <h3>{name}</h3>
            <dl>
              {entries.map((entry) => (
                <div key={`${entry.keys}/${entry.label}`}>
                  <dt>{entry.label}</dt>
                  <dd>
                    {(entry.keys === ' ' ? [' '] : entry.keys.split(' ')).map((key) => (
                      <Kbd key={key} keys={NAMES[key] ?? key} />
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
