// The seventeen controls in their groups, with a search. A press adds one after
// what is selected; a drag puts it where it is dropped.

import { Icon } from '@astryxdesign/core/Icon'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import type { BuilderControl } from '../../../../app/builder/model.js'
import { findControls } from '../state/controls.js'
import { SectionIcon } from '../state/icons.js'
import { endDrag, startDrag } from './drag.js'
import css from './fields.module.css'

export function Palette(props: {
  readonly onAdd: (control: BuilderControl) => void
  readonly onSection?: () => void
  /** In a menu: the notes show, and nothing is dragged. */
  readonly menu?: boolean
  readonly hasAutoFocus?: boolean
}): ReactNode {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const groups = findControls(query)
  const first = groups[0]?.controls[0]
  const sectionFound = 'section group heading structure'.includes(query.trim().toLowerCase())
  const add = (control: BuilderControl): void => {
    setQuery('')
    props.onAdd(control)
  }
  const walk = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const rows = [...(list.current?.querySelectorAll('button') ?? [])]
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const next = rows[event.key === 'ArrowDown' ? at + 1 : at - 1]
    event.preventDefault()
    event.stopPropagation()
    if (next === undefined && event.key === 'ArrowUp')
      event.currentTarget.querySelector('input')?.focus()
    next?.focus()
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside
    <div className={css.palette} data-menu={props.menu === true ? '' : undefined} onKeyDown={walk}>
      <div className={css.paletteSearch}>
        <TextInput
          label="Search fields to add"
          isLabelHidden
          type="search"
          size="sm"
          width="100%"
          placeholder="Search fields to add"
          startIcon="search"
          value={query}
          hasAutoFocus={props.hasAutoFocus === true}
          autoComplete="off"
          data-palette-search=""
          onChange={(value) => setQuery(value)}
          onEnter={() => {
            if (first !== undefined) add(first.control)
            else if (sectionFound) props.onSection?.()
          }}
        />
      </div>
      <div ref={list} className={css.paletteList}>
        {groups.map(({ group, controls }) => (
          <section key={group} aria-label={group}>
            <h3 className={css.groupName}>{group}</h3>
            {controls.map((entry) => (
              <button
                key={entry.control}
                type="button"
                className={css.control}
                data-add={entry.control}
                draggable={props.menu !== true}
                title={props.menu === true ? undefined : entry.note}
                onClick={() => add(entry.control)}
                onDragStart={(event) =>
                  startDrag(event, { kind: 'control', control: entry.control }, entry.name)
                }
                onDragEnd={endDrag}
              >
                <Icon icon={entry.icon} size="sm" color="secondary" />
                <span className="truncate">{entry.name}</span>
                {props.menu === true ? <span className={css.controlNote}>{entry.note}</span> : null}
              </button>
            ))}
          </section>
        ))}
        {props.onSection !== undefined && sectionFound ? (
          <section aria-label="Layout">
            <h3 className={css.groupName}>Layout</h3>
            <button
              type="button"
              className={css.control}
              data-add="section"
              onClick={props.onSection}
            >
              <Icon icon={SectionIcon} size="sm" color="secondary" />
              <span className="truncate">Section</span>
              {props.menu === true ? (
                <span className={css.controlNote}>A heading with its fields</span>
              ) : null}
            </button>
          </section>
        ) : null}
        {groups.length === 0 && !sectionFound ? (
          <p className={css.nothing}>No field type matches “{query}”</p>
        ) : null}
      </div>
    </div>
  )
}
