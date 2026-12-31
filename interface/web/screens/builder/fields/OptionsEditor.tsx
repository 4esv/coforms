// The options of a choice field: one row each. A list that is pasted into any
// row becomes rows, Enter starts the next one, and the whole list can be
// written as text.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { TextInput } from '@astryxdesign/core/TextInput'
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { count } from '../../../lib/words.js'
import { PlusIcon, TrashIcon } from '../../../ui/icons.js'
import css from './fields.module.css'
import { LiveText } from './LiveText.js'
import { linesOf, optionRenamed, pasteOptions } from './options.js'

export function OptionsEditor(props: {
  readonly options: readonly string[]
  readonly onChange: (options: readonly string[]) => void
  /** A person left a row whose option has another name now. */
  readonly onRename?: (from: string, to: string) => void
  readonly isDisabled?: boolean
}): ReactNode {
  const { options, onChange, isDisabled = false } = props
  const [asText, setAsText] = useState(options.length > 12)
  // The draft keeps no empty option, so a row that is being written lives here.
  const [rows, setRows] = useState<readonly string[]>(options)
  const list = useRef<HTMLDivElement>(null)
  // What the row said, and the list it stood in, when the person came to it.
  const began = useRef<{ readonly row: string; readonly options: readonly string[] }>(undefined)
  const [focus, setFocus] = useState<number | undefined>(undefined)
  const given = options.join('\n')
  const held = rows
    .filter((row) => row.trim() !== '')
    .map((row) => row.trim())
    .join('\n')
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a list that differs from the rows replaces them
  useEffect(() => {
    if (given !== held) setRows(options)
  }, [given])
  useEffect(() => {
    if (focus === undefined) return
    list.current?.querySelectorAll('input')[focus]?.focus()
    setFocus(undefined)
  }, [focus])
  const write = (next: readonly string[], at?: number): void => {
    setRows(next)
    onChange(next.map((row) => row.trim()).filter((row) => row !== ''))
    if (at !== undefined) setFocus(at)
  }
  const twice = rows.filter((row, at) => row.trim() !== '' && rows.indexOf(row) !== at)
  if (asText) {
    return (
      <div className={css.options}>
        <LiveText
          label="Options"
          description="One on each line. Paste a list from a spreadsheet or a document."
          rows={Math.min(14, Math.max(6, options.length + 1))}
          value={given}
          isDisabled={isDisabled}
          name="options"
          onChange={(text) => onChange(linesOf(text))}
        />
        <div className={css.optionsEnd}>
          <span className={css.count}>{count(options.length, 'option')}</span>
          <Button label="Edit as rows" size="sm" variant="ghost" onClick={() => setAsText(false)} />
        </div>
      </div>
    )
  }
  return (
    <fieldset className={css.options}>
      <legend className="sr-only">Options</legend>
      <div ref={list} className={css.optionRows}>
        {rows.map((row, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an option has no identity but its place
          <div key={at} className={css.option}>
            <TextInput
              label={`Option ${at + 1}`}
              isLabelHidden
              size="sm"
              width="100%"
              value={row}
              isDisabled={isDisabled}
              autoComplete="off"
              data-option={at}
              {...(twice.includes(row) && rows.indexOf(row) !== at
                ? { status: { type: 'warning' as const, message: 'This option is there already.' } }
                : {})}
              onChange={(next) => write(rows.map((held, index) => (index === at ? next : held)))}
              onFocus={() => {
                began.current = { row: row.trim(), options }
              }}
              onBlur={() => {
                const { current: from } = began
                began.current = undefined
                if (
                  from !== undefined &&
                  optionRenamed(from.options, options, from.row, row.trim())
                )
                  props.onRename?.(from.row, row.trim())
              }}
              onPaste={(event: ClipboardEvent<HTMLInputElement>) => {
                const lines = linesOf(event.clipboardData.getData('text/plain'))
                if (lines.length < 2) return
                event.preventDefault()
                write(pasteOptions(rows, at, lines), at + lines.length - 1)
              }}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  write([...rows.slice(0, at + 1), '', ...rows.slice(at + 1)], at + 1)
                } else if (event.key === 'Backspace' && row === '' && rows.length > 1) {
                  event.preventDefault()
                  write(
                    rows.filter((_, index) => index !== at),
                    Math.max(0, at - 1)
                  )
                } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                  event.preventDefault()
                  event.stopPropagation()
                  const to = at + (event.key === 'ArrowUp' ? -1 : 1)
                  if (to < 0 || to >= rows.length) return
                  const next = [...rows]
                  next.splice(to, 0, ...next.splice(at, 1))
                  write(next, to)
                }
              }}
            />
            {isDisabled ? null : (
              <IconButton
                label={`Remove ${row === '' ? `option ${at + 1}` : row}`}
                size="sm"
                variant="ghost"
                icon={<Icon icon={TrashIcon} size="sm" />}
                onClick={() => write(rows.filter((_, index) => index !== at))}
              />
            )}
          </div>
        ))}
      </div>
      {isDisabled ? null : (
        <div className={css.optionsEnd}>
          <Button
            label="Add option"
            size="sm"
            variant="ghost"
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-add-option=""
            onClick={() => write([...rows, ''], rows.length)}
          />
          <Button
            label="Paste a list"
            size="sm"
            variant="ghost"
            data-options-text=""
            onClick={() => setAsText(true)}
          />
        </div>
      )}
    </fieldset>
  )
}
