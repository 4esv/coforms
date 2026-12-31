// The parts that every tab of the builder uses: the resizable regions, the
// inspector, who else is at a place, and a conflict where it happened.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Heading } from '@astryxdesign/core/Heading'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import type { ReactNode } from 'react'
import { atConflict } from '../../../../app/builder/merge.js'
import { givenName } from '../../../../app/format.js'
import { useBuilder } from '../state/builder.js'
import {
  changedWords,
  conflictName,
  controlOf,
  partName,
  partsOf,
  placeName,
  placeOf,
  placeOfConflict,
  placeOfPath,
  valueWords,
  whoWords,
} from '../state/places.js'
import css from './parts.module.css'

/** The regions of a tab: what one picks from, what one works on, and its settings. The widths are kept. */
export function Split(props: {
  readonly id: string
  readonly start?: ReactNode
  readonly startLabel?: string
  readonly end?: ReactNode
  readonly endLabel?: string
  readonly children: ReactNode
}): ReactNode {
  const start = useResizable({
    defaultSize: 272,
    minSize: 220,
    maxSize: 400,
    autoSaveId: `coforms.builder.${props.id}.start`,
  })
  const end = useResizable({
    defaultSize: 328,
    minSize: 288,
    maxSize: 520,
    autoSaveId: `coforms.builder.${props.id}.end`,
  })
  return (
    <div className={css.split}>
      {props.start === undefined ? null : (
        <>
          <section
            className={css.side}
            style={{ inlineSize: start.size }}
            aria-label={props.startLabel}
          >
            {props.start}
          </section>
          <ResizeHandle
            resizable={start}
            hasDivider
            isAlwaysVisible={false}
            label={`Width of ${props.startLabel ?? 'the first region'}`}
          />
        </>
      )}
      <div className={css.middle}>{props.children}</div>
      {props.end === undefined ? null : (
        <>
          <ResizeHandle
            resizable={end}
            isReversed
            hasDivider
            isAlwaysVisible={false}
            label={`Width of ${props.endLabel ?? 'the last region'}`}
          />
          <section
            className={css.side}
            style={{ inlineSize: end.size }}
            aria-label={props.endLabel}
            data-panel=""
          >
            {props.end}
          </section>
        </>
      )}
    </div>
  )
}

/** The settings of what is selected. */
export function Inspector(props: {
  readonly title: string
  /** What it is: "Amount", "3 fields". */
  readonly note?: ReactNode
  readonly actions?: ReactNode
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className={css.inspector}>
      <header className={css.inspectorHead}>
        <div className={css.inspectorTitle}>
          <Heading level={2} maxLines={2}>
            {props.title}
          </Heading>
          {props.note === undefined ? null : <span className={css.note}>{props.note}</span>}
        </div>
        {props.actions === undefined ? null : <div className={css.actions}>{props.actions}</div>}
      </header>
      <div className={css.inspectorBody}>{props.children}</div>
    </div>
  )
}

/** One group of settings, closed when it is seldom needed. */
export function InspectorGroup(props: {
  readonly title: string
  /** In short what it holds, while it is closed. */
  readonly summary?: string
  readonly defaultOpen?: boolean
  readonly children: ReactNode
}): ReactNode {
  return (
    <section className={css.group} aria-label={props.title}>
      <Collapsible
        defaultIsOpen={props.defaultOpen !== false}
        trigger={
          <span className={css.groupTitle}>
            {props.title}
            {props.summary === undefined ? null : <span className={css.note}>{props.summary}</span>}
          </span>
        }
      >
        <div className={css.groupBody}>{props.children}</div>
      </Collapsible>
    </section>
  )
}

const inControl = (control: string | undefined): string =>
  control === undefined ? 'here' : `in ${control}`

/** What another person just changed at a place, beside its settings (RT-2). */
export function Changed({ place }: { readonly place: string }): ReactNode {
  const recent = useBuilder().recent.get(place)
  if (recent === undefined) return null
  return (
    <p className={css.changed} data-changed="">
      {changedWords(recent)}
    </p>
  )
}

/** The others who are at a place; `inside` counts the fields of a step too. */
export function Here(props: { readonly place: string; readonly inside?: boolean }): ReactNode {
  const { people } = useBuilder()
  const here = people.filter((person) => {
    const at = partsOf(person.where ?? '')
    if (at.step === undefined) return props.place === 'flow' && person.where === 'flow'
    return placeOf(at.step, props.inside === true ? undefined : at.field) === props.place
  })
  if (here.length === 0) return null
  return (
    <span className={css.here}>
      {here.map((person) => (
        <Tooltip
          key={person.id}
          content={`${person.displayName} is ${inControl(controlOf(person.where ?? ''))}`}
        >
          <span data-presence-flag={person.id}>
            <Avatar
              name={givenName(person.displayName)}
              alt={person.displayName}
              size={16}
              tooltip={false}
            />
          </span>
        </Tooltip>
      ))}
    </span>
  )
}

/** The conflicts at a place: both values and one choice. Nothing else waits for it (A1). */
export function ConflictBox({ place }: { readonly place: string }): ReactNode {
  const builder = useBuilder()
  const { model } = builder
  const open = builder.conflicts.filter(({ path }) => placeOfConflict(model, path) === place)
  return open.map((conflict) => {
    const author = builder.authors.get(placeOfPath(conflict.path)) ?? 'Someone else'
    const part = partName(conflict.path)
    const mine = conflict.order === true ? conflict.mine : atConflict(builder.definition, conflict)
    const words = (value: unknown): string =>
      conflict.order === true
        ? (value as readonly string[])
            .map((key) => placeName(builder.model, placeOf(partsOf(place).step, key)))
            .join(', ')
        : conflict.together !== undefined
          ? whoWords(builder, value)
          : valueWords(builder, conflict.path, value)
    return (
      <section
        key={conflict.path}
        className={css.conflict}
        data-conflict={conflict.path}
        aria-label="Two versions"
      >
        <Banner
          status="warning"
          collapsible={false}
          title={`You and ${author} both changed ${conflict.together !== undefined ? 'who decides' : part === '' ? conflictName(model, conflict) : part}`}
        >
          <dl className={css.versions}>
            <div>
              <dt>You set</dt>
              <dd>{words(mine)}</dd>
              <dd>
                <Button
                  label="Keep mine"
                  size="sm"
                  data-keep-mine={conflict.path}
                  onClick={() => builder.resolve(conflict.path, 'mine')}
                />
              </dd>
            </div>
            <div>
              <dt>{author} set</dt>
              <dd>{words(conflict.theirs)}</dd>
              <dd>
                <Button
                  label="Use theirs"
                  size="sm"
                  data-take-theirs={conflict.path}
                  onClick={() => builder.resolve(conflict.path, 'theirs')}
                />
              </dd>
            </div>
          </dl>
        </Banner>
      </section>
    )
  })
}
