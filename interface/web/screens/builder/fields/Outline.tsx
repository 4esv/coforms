// The steps of the form, and the sections and fields of the one that is open as
// a tree. It moves and selects what the canvas shows.

import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { List, ListItem } from '@astryxdesign/core/List'
import { TreeList, type TreeListItemData } from '@astryxdesign/core/TreeList'
import { type MouseEvent, type ReactNode, useEffect, useRef } from 'react'
import { addStep, fieldName, stepName } from '../../../../app/builder/edits.js'
import type { BuilderField } from '../../../../app/builder/model.js'
import { count } from '../../../lib/words.js'
import { PlusIcon } from '../../../ui/icons.js'
import { Here } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { CONTROL_NAMES } from '../state/controls.js'
import { CONTROL_ICONS, SectionIcon } from '../state/icons.js'
import { placeOf } from '../state/places.js'
import { partsOfStep, sectionName } from '../state/sections.js'
import { accessOf } from '../state/shared.js'
import { useFieldsTab } from './commands.js'
import { type Dragged, endDrag, startDrag, useDrop } from './drag.js'
import css from './fields.module.css'

export function Outline(props: { readonly onOpen?: () => void }): ReactNode {
  const builder = useBuilder()
  const { commands } = useFieldsTab()
  const { step, may } = builder
  const root = useRef<HTMLDivElement>(null)
  const last = builder.fields.at(-1) ?? builder.section
  useEffect(() => {
    if (last === undefined) return
    const row = root.current?.querySelector(`[data-key="${CSS.escape(last)}"]`)
    row?.closest('[role=treeitem]')?.firstElementChild?.scrollIntoView({ block: 'nearest' })
  }, [last])
  const { line, handlers } = useDrop((what: Dragged, spot) => {
    if (what.kind === 'control') commands.add(what.control, spot)
    else if (what.kind === 'fields') commands.place(what.keys, spot)
    else commands.placeSection(what.key, spot.before)
  }, may.build)

  const fieldItem = (field: BuilderField): TreeListItemData => {
    const chosen = builder.fields.includes(field.key)
    return {
      id: `field:${builder.identityOf(field.key)}`,
      isSelected: chosen,
      startContent: <Icon icon={CONTROL_ICONS[field.control]} size="sm" color="secondary" />,
      label: (
        // biome-ignore lint/a11y/noStaticElementInteractions: the row is the control; this part of it can be dragged
        <span
          className={css.outlineRow}
          data-slot="field"
          data-key={field.key}
          data-section={field.section}
          data-outline-field={field.key}
          data-muted={accessOf(step, field.key) === 'hidden' ? '' : undefined}
          title={`${fieldName(field)}, ${CONTROL_NAMES[field.control]}`}
          draggable={may.build}
          onDragStart={(event) =>
            startDrag(
              event,
              { kind: 'fields', keys: chosen ? builder.fields : [field.key] },
              fieldName(field)
            )
          }
          onDragEnd={endDrag}
        >
          <span className="truncate">{fieldName(field)}</span>
        </span>
      ),
      endContent: <Marks field={field} place={placeOf(step.key, field.key)} />,
      onClick: (event: MouseEvent) => {
        commands.pick(field.key, {
          toggle: event.ctrlKey || event.metaKey,
          range: event.shiftKey,
        })
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) props.onOpen?.()
      },
    }
  }
  const items: TreeListItemData[] = partsOfStep(step).flatMap(({ section, fields }) =>
    section === undefined
      ? fields.map(fieldItem)
      : [
          {
            id: `section:${section.key}`,
            isSelected: builder.section === section.key,
            isExpanded: true,
            startContent: <Icon icon={SectionIcon} size="sm" color="secondary" />,
            label: (
              // biome-ignore lint/a11y/noStaticElementInteractions: the row is the control; this part of it can be dragged
              <span
                className={css.outlineRow}
                data-slot="section"
                data-key={section.key}
                data-section={section.key}
                data-outline-section={section.key}
                draggable={may.build}
                onDragStart={(event) =>
                  startDrag(event, { kind: 'section', key: section.key }, sectionName(section))
                }
                onDragEnd={endDrag}
              >
                <span className="truncate">{sectionName(section)}</span>
              </span>
            ),
            endContent: <span className={css.count}>{fields.length}</span>,
            onClick: () => {
              builder.selectSection(section.key)
              props.onOpen?.()
            },
            children: fields.map(fieldItem),
          },
        ]
  )
  return (
    <div ref={root} className={css.outline}>
      <div className={css.outlineHead}>
        <h2>Steps</h2>
        {may.build ? (
          <IconButton
            label="Add step"
            size="sm"
            variant="ghost"
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-add-step=""
            onClick={() => {
              let key = ''
              builder.edit(`add step ${builder.model.steps.length}`, (model) => {
                key = addStep(model, builder.stepIndex + 1)
              })
              builder.select(key)
            }}
          />
        ) : null}
      </div>
      <List density="compact" aria-label="Steps">
        {builder.model.steps.map((entry, index) => (
          <ListItem
            key={entry.key}
            isSelected={index === builder.stepIndex}
            data-step={entry.key}
            data-place={placeOf(entry.key)}
            startContent={<span className={css.stepNumber}>{index + 1}</span>}
            label={<span className="truncate">{stepName(entry)}</span>}
            endContent={
              <>
                <Here place={placeOf(entry.key)} inside={index !== builder.stepIndex} />
                <span className={css.count}>
                  <span aria-hidden="true">{entry.fields.length}</span>
                  <span className="sr-only">{count(entry.fields.length, 'field')}</span>
                </span>
              </>
            }
            onClick={() => builder.select(entry.key)}
          />
        ))}
      </List>
      <div className={css.outlineHead}>
        <h2 className="truncate">Fields of {stepName(step)}</h2>
        {may.build ? (
          <IconButton
            label="Add section"
            size="sm"
            variant="ghost"
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-add-section=""
            onClick={() => commands.addSection()}
          />
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className={css.nothing}>No fields yet</p>
      ) : (
        <div className={css.tree} data-outline="" {...handlers}>
          <TreeList
            key={step.key}
            items={items}
            density="compact"
            variant="noGuides"
            aria-label={`Fields of ${stepName(step)}`}
          />
          {line === undefined ? null : (
            <span className={css.dropLine} style={{ insetBlockStart: line }} />
          )}
        </div>
      )}
    </div>
  )
}

/** Beside a field in the tree: who is there, and whether it must be answered. */
function Marks(props: { readonly field: BuilderField; readonly place: string }): ReactNode {
  return (
    <span className={css.marks}>
      <Here place={props.place} />
      {props.field.required ? (
        <span className={css.count} title="Required">
          <span aria-hidden="true">*</span>
          <span className="sr-only">Required</span>
        </span>
      ) : null}
    </span>
  )
}
