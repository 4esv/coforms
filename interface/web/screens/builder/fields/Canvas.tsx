// The form of a step as the people who fill it in see it, made of the same
// parts (ui/form). A field is selected, named, moved and added in its place.

import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Popover } from '@astryxdesign/core/Popover'
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { fieldName, outcomeLabel, stepName } from '../../../../app/builder/edits.js'
import {
  type BuilderControl,
  type BuilderField,
  type BuilderSection,
  optionList,
  splitList,
} from '../../../../app/builder/model.js'
import type { FormField, JsonValue } from '../../../../app/form.js'
import { outcomeVerb, refuses } from '../../../lib/words.js'
import { Field, Fields } from '../../../ui/form/index.js'
import { CopyIcon, PlusIcon, TrashIcon } from '../../../ui/icons.js'
import { usePhone } from '../../../ui/table.js'
import { Here } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { GripIcon } from '../state/icons.js'
import { changedWords, partsOf, placeOf, placeOfConflict } from '../state/places.js'
import { partsOfStep, sectionName, sectionTarget } from '../state/sections.js'
import { accessOf } from '../state/shared.js'
import { type Spot, stepLine, useFieldsTab } from './commands.js'
import { type Dragged, endDrag, startDrag, useDrop } from './drag.js'
import css from './fields.module.css'
import { useLiveText } from './LiveText.js'
import { Palette } from './Palette.js'
import { ruleWords } from './rules.js'

const QUICK: readonly (readonly [BuilderControl, string])[] = [
  ['text', 'Short text'],
  ['long-text', 'Long text'],
  ['select', 'Choice'],
  ['date', 'Date'],
]

export function Canvas(): ReactNode {
  const builder = useBuilder()
  const { commands } = useFieldsTab()
  const { step, may, model } = builder
  const phone = usePhone()
  const [adding, setAdding] = useState<Spot | undefined>(undefined)
  const anchor = useRef<HTMLElement>(null)
  const ground = useRef<HTMLDivElement>(null)
  // Another step is another form, so it starts at its top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the step is what changes
  useEffect(() => {
    if (builder.fields.length === 0) ground.current?.scrollTo({ top: 0 })
  }, [step.key])
  const { line, handlers } = useDrop((what: Dragged, spot) => {
    if (what.kind === 'control') commands.add(what.control, spot)
    else if (what.kind === 'fields') commands.place(what.keys, spot)
    else commands.placeSection(what.key, spot.before)
  }, may.build && !phone)
  const parts = partsOfStep(step)
  const asks = step.fields.filter((field) => field.control !== 'static')
  const mostlyRequired = asks.filter((field) => field.required).length * 2 >= asks.length
  const first = builder.fields.at(-1) ?? parts[0]?.fields[0]?.key
  const insert = (spot: Spot) => (button: HTMLElement) => {
    anchor.current = button
    setAdding(spot)
  }
  const conditions = (target: string): readonly string[] =>
    step.rules
      .filter((rule) => splitList(rule.targets).includes(target))
      .map((rule) => ruleWords(model, step, rule))

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a press on the empty ground selects nothing
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape does the same
    <div
      ref={ground}
      className={css.canvas}
      data-canvas=""
      {...handlers}
      onClick={(event) => {
        if (event.target === event.currentTarget) builder.select(step.key)
      }}
    >
      {line === undefined ? null : (
        <span className={css.canvasLine} style={{ insetBlockStart: line }} />
      )}
      <div className={css.sheetHead}>
        <span className="truncate">{stepLine(builder)}</span>
        <span className="truncate">
          {step.targets.length === 0
            ? 'No assignee'
            : step.targets.map(builder.targetWords).join(', ')}
        </span>
      </div>
      <article
        className={css.sheet}
        aria-label={`Form of ${stepName(step)}`}
        data-place={placeOf(step.key)}
      >
        <header className={css.formHead}>
          <Heading level={2}>{builder.stepIndex === 0 ? builder.title : stepName(step)}</Heading>
          {builder.stepIndex === 0 && typeof model.raw?.description === 'string' ? (
            <p>{model.raw.description}</p>
          ) : null}
        </header>
        {step.fields.length === 0 && step.sections.length === 0 ? (
          <div className={css.firstField}>
            <h3>{may.build ? 'Add the first field' : 'This step has no fields'}</h3>
            {may.build ? (
              <>
                <p>
                  Choose one here, or drag any type from the list.
                  {builder.stepIndex > 0
                    ? ' The settings of the step can show the answers of earlier steps.'
                    : ''}
                </p>
                <div className={css.quick}>
                  {QUICK.map(([control, label]) => (
                    <Button
                      key={control}
                      label={label}
                      data-quick={control}
                      onClick={() => commands.add(control)}
                    />
                  ))}
                </div>
              </>
            ) : null}
          </div>
        ) : null}
        {parts.map(({ section, fields }) => (
          <section
            key={section?.key ?? ''}
            className={css.part}
            data-titled={section === undefined ? undefined : ''}
            aria-label={section === undefined ? undefined : sectionName(section)}
          >
            {section === undefined ? null : (
              <SectionHead section={section} notes={conditions(sectionTarget(section.key))} />
            )}
            <Fields mostlyRequired={mostlyRequired}>
              {fields.map((field) => (
                <CanvasField
                  key={builder.identityOf(field.key)}
                  field={field}
                  notes={conditions(field.key)}
                  isFirst={field.key === first}
                  onInsert={insert({ section: field.section, before: field.key })}
                />
              ))}
            </Fields>
            {may.build && (section !== undefined || fields.length > 0) ? (
              <div className={css.partEnd}>
                <Button
                  label="Add field"
                  size="sm"
                  variant="ghost"
                  icon={<Icon icon={PlusIcon} size="sm" />}
                  data-add-field={section?.key ?? ''}
                  onClick={(event: MouseEvent<HTMLElement>) =>
                    insert({ section: section?.key ?? '' })(event.currentTarget)
                  }
                />
              </div>
            ) : null}
          </section>
        ))}
        {step.fields.length === 0 ? null : (
          <footer className={css.outcomes} inert>
            {splitList(step.outcomes).map((outcome, index) => (
              <Button
                key={outcome}
                label={
                  outcomeLabel(step, outcome) ??
                  (builder.stepIndex === 0 ? 'Review and submit' : outcomeVerb(outcome))
                }
                variant={index === 0 && !refuses(outcome) ? 'primary' : 'secondary'}
              />
            ))}
          </footer>
        )}
      </article>
      {may.build && step.fields.length > 0 ? (
        <div className={css.sheetEnd}>
          <Button
            label="Add section"
            size="sm"
            variant="ghost"
            icon={<Icon icon={PlusIcon} size="sm" />}
            onClick={() => commands.addSection(step.sections.at(-1)?.key)}
          />
        </div>
      ) : null}
      {may.build ? (
        <Popover
          label="Add a field"
          anchorRef={anchor as RefObject<HTMLElement>}
          isOpen={adding !== undefined}
          onOpenChange={(open) => !open && setAdding(undefined)}
          width={phone ? 320 : 380}
          padding={0}
          content={
            adding === undefined ? null : (
              <Palette
                menu
                hasAutoFocus
                onAdd={(control) => {
                  const spot = adding
                  setAdding(undefined)
                  commands.add(control, spot)
                }}
              />
            )
          }
        />
      ) : null}
    </div>
  )
}

/** The field as the real form gets it. */
function shown(field: BuilderField): FormField {
  const value = field.raw?.default as JsonValue | undefined
  return {
    key: field.key,
    control: field.control,
    label: fieldName(field),
    ...(field.statement === undefined ? {} : { statement: field.statement }),
    ...(typeof field.raw?.help === 'string' ? { help: field.raw.help } : {}),
    ...(typeof field.raw?.currency === 'string' ? { currency: field.raw.currency } : {}),
    options: optionList(field),
    required: field.required,
    editable: true,
    ...(value === undefined ? {} : { value }),
  }
}

function CanvasField(props: {
  readonly field: BuilderField
  /** Its conditions, in words. */
  readonly notes: readonly string[]
  /** The one stop of the Tab key in the canvas. */
  readonly isFirst: boolean
  readonly onInsert: (button: HTMLElement) => void
}): ReactNode {
  const { field, notes } = props
  const builder = useBuilder()
  const { commands, editing } = useFieldsTab()
  const { step, may } = builder
  const chosen = builder.fields.includes(field.key)
  const alone = chosen && builder.fields.length === 1
  const place = placeOf(step.key, field.key)
  const access = accessOf(step, field.key)
  const other = builder.people.find((person) => {
    const at = partsOf(person.where ?? '')
    return at.step !== undefined && placeOf(at.step, at.field) === place
  })
  const recent = builder.recent.get(place)
  const conflict = builder.conflicts.some(
    (entry) => placeOfConflict(builder.model, entry.path) === place
  )
  const named = editing?.kind === 'field' && editing.key === field.key
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (alone) row.current?.scrollIntoView({ block: 'nearest' })
  }, [alone])
  return (
    <div
      ref={row}
      className={css.row}
      data-slot="field"
      data-key={field.key}
      data-section={field.section}
      data-canvas-field={field.key}
      data-place={place}
      data-chosen={chosen ? '' : undefined}
      data-alone={alone ? '' : undefined}
      data-peer={other === undefined ? undefined : ''}
      data-recent={recent === undefined ? undefined : ''}
      data-conflict-mark={conflict ? '' : undefined}
      data-access={access}
    >
      {may.build ? (
        <button
          type="button"
          className={css.insert}
          aria-label={`Add a field before ${fieldName(field)}`}
          tabIndex={-1}
          onClick={(event) => props.onInsert(event.currentTarget)}
        >
          <Icon icon={PlusIcon} size="xsm" color="inherit" />
        </button>
      ) : null}
      {/* biome-ignore lint/a11y/useSemanticElements: a button must not hold the controls of the form */}
      <div
        role="button"
        tabIndex={props.isFirst ? 0 : -1}
        aria-pressed={chosen}
        aria-label={`${fieldName(field)}, ${field.control}${field.required ? ', required' : ''}`}
        className={css.press}
        data-focus-key={field.key}
        draggable={may.build && !named}
        onDragStart={(event) =>
          startDrag(
            event,
            { kind: 'fields', keys: chosen ? builder.fields : [field.key] },
            fieldName(field)
          )
        }
        onDragEnd={endDrag}
        onClick={(event) =>
          commands.pick(field.key, {
            toggle: event.ctrlKey || event.metaKey,
            range: event.shiftKey,
          })
        }
        onDoubleClick={() => may.text && commands.edit({ kind: 'field', key: field.key })}
        onKeyDown={(event) => {
          if (event.key !== ' ' || event.target !== event.currentTarget) return
          event.preventDefault()
          commands.pick(field.key, { toggle: true })
        }}
      >
        <Field
          field={shown(field)}
          value={shown(field).value}
          mode={access === 'read' ? 'read' : 'inactive'}
        />
      </div>
      {named ? <LabelInput field={field} row={row} /> : null}
      {access === 'hidden' ? (
        <p className={css.rule}>Not shown to the people of this step</p>
      ) : null}
      {notes.map((note) => (
        <p key={note} className={css.rule}>
          {note}
        </p>
      ))}
      <span className={css.who}>
        <Here place={place} />
        {recent === undefined ? null : <span>{changedWords(recent)}</span>}
      </span>
      {alone && may.build && !named ? <FieldActions field={field} /> : null}
    </div>
  )
}

/** What one does most with a field, at the field. */
function FieldActions({ field }: { readonly field: BuilderField }): ReactNode {
  const { commands } = useFieldsTab()
  return (
    <div className={css.actions} role="toolbar" aria-label={`Actions for ${fieldName(field)}`}>
      <span className={css.grip} aria-hidden="true">
        <Icon icon={GripIcon} size="sm" color="secondary" />
      </span>
      <IconButton
        label="Move up"
        size="sm"
        variant="ghost"
        icon={<Icon icon="arrowUp" size="sm" />}
        onClick={() => commands.move(-1)}
      />
      <IconButton
        label="Move down"
        size="sm"
        variant="ghost"
        icon={<Icon icon="arrowDown" size="sm" />}
        onClick={() => commands.move(1)}
      />
      <IconButton
        label="Duplicate"
        size="sm"
        variant="ghost"
        icon={<Icon icon={CopyIcon} size="sm" />}
        onClick={commands.duplicate}
      />
      <IconButton
        label="Remove"
        size="sm"
        variant="ghost"
        icon={<Icon icon={TrashIcon} size="sm" />}
        onClick={commands.remove}
      />
    </div>
  )
}

/** The label, written where it stands. It covers the words of the control and nothing else. */
function LabelInput(props: {
  readonly field: BuilderField
  readonly row: RefObject<HTMLDivElement | null>
}): ReactNode {
  const { field, row } = props
  const { edit, step } = useBuilder()
  const { commands } = useFieldsTab()
  const place = placeOf(step.key, field.key)
  const [text, change] = useLiveText(field.label, (next) =>
    edit(`${place}/label`, (model) => {
      for (const entry of model.steps)
        for (const held of entry.fields) if (held.key === field.key) held.label = next
    })
  )
  const [box, setBox] = useState<{ top: number; left: number } | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  // Once, where the label is when the edit starts.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place does not move while one types
  useLayoutEffect(() => {
    const root = row.current
    const words = root === null ? undefined : wordsIn(root, fieldName(field))
    const from = root?.getBoundingClientRect()
    if (from !== undefined && words !== undefined) {
      setBox({ top: words.top - from.top, left: words.left - from.left })
    }
  }, [])
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const done = (): void => {
    commands.edit(undefined)
    commands.settle(field.key)
  }
  return (
    <input
      ref={input}
      className={css.labelInput}
      style={{ insetBlockStart: (box?.top ?? 12) - 4, insetInlineStart: (box?.left ?? 12) - 6 }}
      aria-label="Label"
      placeholder="What do you ask?"
      data-label-input={field.key}
      value={text}
      onChange={(event) => change(event.target.value)}
      onBlur={done}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        const press = row.current?.querySelector<HTMLElement>('[data-focus-key]')
        press?.focus()
      }}
    />
  )
}

/** Where a text stands on the screen. */
function wordsIn(root: HTMLElement, text: string): DOMRect | undefined {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent?.trim() !== text) continue
    if (node.parentElement?.closest('.sr-only') != null) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.width > 0) return box
  }
  return undefined
}

function SectionHead(props: {
  readonly section: BuilderSection
  readonly notes: readonly string[]
}): ReactNode {
  const { section, notes } = props
  const builder = useBuilder()
  const { commands, editing } = useFieldsTab()
  const { may } = builder
  const name = sectionName(section)
  const chosen = builder.section === section.key
  const named = editing?.kind === 'section' && editing.key === section.key
  const [text, setText] = useState(name)
  const input = useRef<HTMLInputElement>(null)
  const current = useRef(name)
  current.current = name
  useEffect(() => {
    if (!named) return
    setText(current.current)
    requestAnimationFrame(() => input.current?.select())
    // The name of somebody else must not replace what is typed, so only the opening reads it.
  }, [named])
  if (named) {
    return (
      <div
        className={css.sectionHead}
        data-slot="section"
        data-key={section.key}
        data-section={section.key}
      >
        <input
          ref={input}
          // biome-ignore lint/a11y/noAutofocus: the person asked to write the name
          autoFocus
          className={css.sectionInput}
          aria-label="Name of the section"
          data-section-input={section.key}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            commands.edit(undefined)
            commands.renameSection(section.key, text)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setText(name)
            if (event.key !== 'Enter' && event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
          }}
        />
      </div>
    )
  }
  return (
    <div
      className={css.sectionHead}
      data-slot="section"
      data-key={section.key}
      data-section={section.key}
      data-chosen={chosen ? '' : undefined}
    >
      <button
        type="button"
        className={css.sectionPress}
        aria-pressed={chosen}
        data-canvas-section={section.key}
        draggable={may.build}
        onDragStart={(event) => startDrag(event, { kind: 'section', key: section.key }, name)}
        onDragEnd={endDrag}
        onClick={() => builder.selectSection(section.key)}
        onDoubleClick={() => may.build && commands.edit({ kind: 'section', key: section.key })}
      >
        <Heading level={3}>{name}</Heading>
      </button>
      {section.collapsed ? <span className={css.count}>Closed at first</span> : null}
      {notes.map((note) => (
        <span key={note} className={css.count}>
          {note}
        </span>
      ))}
    </div>
  )
}
