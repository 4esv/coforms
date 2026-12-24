// The Fields tab: what one adds and the outline at the start, the form in the
// middle, the settings of what is selected at the end. On a phone one region
// at a time.

import { BottomSheet } from '@astryxdesign/core/BottomSheet'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fieldName, stepName } from '../../../../app/builder/edits.js'
import { useListedShortcuts } from '../../../lib/shortcuts.js'
import { PlusIcon } from '../../../ui/icons.js'
import { usePhone } from '../../../ui/table.js'
import { Split } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { CONTROL_NAMES } from '../state/controls.js'
import { CONTROL_ICONS } from '../state/icons.js'
import { partsOfStep, sectionName } from '../state/sections.js'
import { Canvas } from './Canvas.js'
import {
  type Commands,
  commandsOf,
  type Editing,
  FieldsContext,
  nameAll,
  useFieldsTab,
} from './commands.js'
import css from './fields.module.css'
import { FieldsInspector } from './Inspectors.js'
import { Outline } from './Outline.js'
import { Palette } from './Palette.js'

const KEYS = [
  { keys: 'a', label: 'Add a field' },
  { keys: 's', label: 'Add a section' },
  { keys: 'up', label: 'Select the field above' },
  { keys: 'down', label: 'Select the field below' },
  { keys: 'Enter', label: 'Edit the label of the field' },
  { keys: 'alt+up', label: 'Move up' },
  { keys: 'alt+down', label: 'Move down' },
  { keys: 'r', label: 'Required, or not' },
  { keys: 'd', label: 'Duplicate' },
  { keys: 'mod+c', label: 'Copy the fields' },
  { keys: 'mod+v', label: 'Paste fields, in any form' },
  { keys: 'Del', label: 'Remove' },
  { keys: 'Escape', label: 'Select nothing' },
].map((entry) => ({ ...entry, group: 'Fields' }))

export default function FieldsTab(): ReactNode {
  const builder = useBuilder()
  const phone = usePhone()
  const [editing, setEditing] = useState<Editing>(undefined)
  const focus = useCallback((key: string) => {
    // The row exists after the render that this act causes.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus()
    )
  }, [])
  const commands = commandsOf(builder, setEditing, focus)
  const value = useMemo(() => ({ commands, editing }), [commands, editing])
  useKeys(commands)
  useListedShortcuts(KEYS)
  return (
    <FieldsContext value={value}>
      {phone ? (
        <PhoneFields />
      ) : (
        <Split
          id="fields"
          start={<Start />}
          startLabel="Outline and field types"
          end={<FieldsInspector />}
          endLabel="Settings"
        >
          <Canvas />
        </Split>
      )}
    </FieldsContext>
  )
}

/** The outline over the palette, with a border that one can move. */
function Start(): ReactNode {
  const { may } = useBuilder()
  const { commands } = useFieldsTab()
  const top = useResizable({
    direction: 'vertical',
    // The tree of a form needs the room; the palette has its search.
    defaultSize: Math.max(300, Math.round((window.innerHeight - 132) * 0.6)),
    minSize: 160,
    maxSize: 900,
    autoSaveId: 'coforms.builder.fields.outline.2',
  })
  if (!may.build) return <Outline />
  return (
    <>
      <div className={css.top} style={{ blockSize: top.size }}>
        <Outline />
      </div>
      <ResizeHandle
        resizable={top}
        direction="vertical"
        hasDivider
        isAlwaysVisible={false}
        label="Height of the outline"
      />
      <Palette onAdd={(control) => commands.add(control)} onSection={() => commands.addSection()} />
    </>
  )
}

const TYPED =
  'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable], [role=combobox]'

/** The keys of the tab. They wait while one types, and while a menu or a dialog is open. */
function useKeys(commands: Commands): void {
  const builder = useBuilder()
  const latest = useRef({ commands, builder })
  latest.current = { commands, builder }
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const { commands, builder } = latest.current
      const target = event.target instanceof Element ? event.target : document.body
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return
      if (target.matches(TYPED) || isCovered()) return
      const at =
        target === document.body || target.closest('[data-canvas], [data-outline]') !== null
      const inTree = target.closest('[data-outline]') !== null
      const chosen = builder.fields.length > 0
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      const run = (act: () => void): void => {
        event.preventDefault()
        event.stopPropagation()
        act()
      }
      if (event.altKey) {
        if (!builder.may.build || !at || (!chosen && builder.section === undefined)) return
        if (key === 'ArrowUp') run(() => commands.move(-1))
        else if (key === 'ArrowDown') run(() => commands.move(1))
        return
      }
      if (key === 'Escape' && at && (chosen || builder.section !== undefined)) {
        run(() => builder.select(builder.step.key))
      } else if ((key === 'ArrowUp' || key === 'ArrowDown') && at && !inTree) {
        run(() => commands.step(key === 'ArrowUp' ? -1 : 1))
      } else if (key === 'Enter' && at && !inTree && chosen && builder.may.text) {
        const last = builder.fields.at(-1)
        const onField = target === document.body || target.matches('[data-focus-key]')
        if (last !== undefined && onField) run(() => commands.edit({ kind: 'field', key: last }))
      } else if (!builder.may.build) {
        return
      } else if (key === 'a') {
        run(() => {
          const search = document.querySelector<HTMLElement>('[data-palette-search]')
          const input = search?.matches('input') ? search : search?.querySelector('input')
          input?.focus()
        })
      } else if (key === 's') run(() => commands.addSection())
      else if (key === 'r' && chosen) run(commands.required)
      else if (key === 'd' && chosen) run(commands.duplicate)
      else if ((key === 'Delete' || key === 'Backspace') && at && chosen) run(commands.remove)
    }
    const busy = (event: Event): boolean => {
      const target = event.target instanceof Element ? event.target : document.body
      return target.matches(TYPED) || isCovered()
    }
    const onCopy = (event: ClipboardEvent): void => {
      const { commands, builder } = latest.current
      if (busy(event) || builder.fields.length === 0) return
      if ((document.getSelection()?.toString() ?? '') !== '') return
      event.clipboardData?.setData('text/plain', commands.copied())
      event.preventDefault()
      const names = builder.step.fields.filter((field) => builder.fields.includes(field.key))
      builder.say(`Copied ${nameAll(names)}`)
      if (event.type === 'cut' && builder.may.build) commands.remove()
    }
    const onPaste = (event: ClipboardEvent): void => {
      const { commands, builder } = latest.current
      if (busy(event) || !builder.may.build) return
      if (commands.paste(event.clipboardData?.getData('text/plain') ?? '')) event.preventDefault()
    }
    // First, so the tree and the canvas do not take a key with Alt as their own.
    window.addEventListener('keydown', onKey, { capture: true })
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCopy)
    document.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true })
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCopy)
      document.removeEventListener('paste', onPaste)
    }
  }, [])
}

const isCovered = (): boolean =>
  document.querySelector(
    'dialog[open], [popover]:popover-open [role=menu], [popover]:popover-open [role=listbox], [popover]:popover-open [role=dialog]'
  ) !== null

/** The phone: the step above, its fields as a list, and the settings in a sheet. */
function PhoneFields(): ReactNode {
  const builder = useBuilder()
  const { commands } = useFieldsTab()
  const { step, may, model } = builder
  const [sheet, setSheet] = useState<'settings' | 'add' | undefined>(undefined)
  const close = (): void => setSheet(undefined)
  return (
    <div className={css.phone}>
      <div className={css.phoneTop}>
        <Selector
          label="Step"
          isLabelHidden
          width="100%"
          value={step.key}
          options={model.steps.map((entry, index) => ({
            value: entry.key,
            label: `${index + 1}. ${stepName(entry)}`,
          }))}
          onChange={(key) => key !== null && builder.select(key)}
        />
        <Button
          label="Step settings"
          onClick={() => {
            builder.select(step.key)
            setSheet('settings')
          }}
        />
      </div>
      {step.fields.length === 0 ? (
        <p className={css.phoneEmpty}>This step has no fields yet.</p>
      ) : null}
      <ul className={css.phoneList}>
        {partsOfStep(step).map(({ section, fields }) => (
          <li key={section?.key ?? ''}>
            {section === undefined ? null : (
              <button
                type="button"
                className={css.phoneSection}
                onClick={() => {
                  builder.selectSection(section.key)
                  setSheet('settings')
                }}
              >
                {sectionName(section)}
              </button>
            )}
            <ul className={css.phoneList}>
              {fields.map((field) => (
                <li key={builder.identityOf(field.key)} className={css.phoneRow}>
                  <button
                    type="button"
                    data-phone-field={field.key}
                    onClick={() => {
                      commands.pick(field.key)
                      setSheet('settings')
                    }}
                  >
                    <Icon icon={CONTROL_ICONS[field.control]} size="md" color="secondary" />
                    <span className={css.phoneWords}>
                      <span>{fieldName(field)}</span>
                      <span className={css.count}>
                        {CONTROL_NAMES[field.control]}
                        {field.required ? ', required' : ''}
                      </span>
                    </span>
                  </button>
                  {may.build ? (
                    <span onPointerDownCapture={() => commands.pick(field.key)}>
                      <MoreMenu
                        label={`Actions for ${fieldName(field)}`}
                        items={[
                          { label: 'Move up', onClick: () => commands.move(-1) },
                          { label: 'Move down', onClick: () => commands.move(1) },
                          { label: 'Duplicate', onClick: commands.duplicate },
                          { label: 'Remove', onClick: commands.remove },
                        ]}
                      />
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {may.build ? (
        <div className={css.phoneAdd}>
          <Button
            label="Add field"
            width="100%"
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-phone-add=""
            onClick={() => setSheet('add')}
          />
          <Button label="Add section" width="100%" onClick={() => commands.addSection()} />
        </div>
      ) : null}
      {sheet === undefined ? null : (
        <BottomSheet
          isOpen
          onOpenChange={(open) => !open && close()}
          label={sheet === 'add' ? 'Add a field' : 'Settings'}
          padding={0}
        >
          <div className={css.phoneSheet}>
            {sheet === 'add' ? (
              <Palette
                menu
                onAdd={(control) => {
                  commands.add(control)
                  setSheet('settings')
                }}
              />
            ) : (
              <FieldsInspector />
            )}
          </div>
        </BottomSheet>
      )}
    </div>
  )
}
