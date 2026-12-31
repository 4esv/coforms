// WF-1, WF-6, AS-1, AS-7, SE-3: the settings that a step and a part of a step
// share: who acts, how many approve, a condition and a length of time.

import { Button } from '@astryxdesign/core/Button'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { Selector } from '@astryxdesign/core/Selector'
import { Tokenizer } from '@astryxdesign/core/Tokenizer'
import { createStaticSource, type SearchableItem } from '@astryxdesign/core/Typeahead'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { fieldName } from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type Condition,
  positiveMinutes,
} from '../../../../app/builder/model.js'
import { list } from '../../../lib/conditions.js'
import { count } from '../../../lib/words.js'
import { useBuilder } from '../state/builder.js'
import { ConditionDialog } from './ConditionDialog.js'
import { readableFields, sourceProblem } from './condition.js'
import {
  inside,
  inUnit,
  type LabelledFields,
  minutesFrom,
  skipWords,
  type TimeUnit,
  unitOf,
} from './facts.js'
import type { People } from './problems.js'
import css from './workflow.module.css'

/** When a step is passed over, or a part of one is left out (WF-1, S05, WF-6). */
export function SkipField(props: {
  readonly label: string
  /** What is the case without a condition. */
  readonly none: string
  readonly dialog: { readonly title: string; readonly lead: string }
  readonly value: Condition | undefined
  readonly model: BuilderModel
  /** The place of the step: a condition reads what the steps before it ask. */
  readonly index: number
  readonly fields: LabelledFields
  readonly locked: boolean
  readonly onChange: (condition: Condition | undefined) => void
}): ReactNode {
  const { index, model } = props
  const builder = useBuilder()
  const latest = useRef(builder)
  latest.current = builder
  const [open, setOpen] = useState(false)
  const refused = useRef(false)
  const words = skipWords({ skipWhen: props.value }, props.fields)
  const save = async (condition: Condition | undefined): Promise<string | undefined> => {
    props.onChange(condition)
    refused.current = false
    // TypeScript is checked by the server, so its answer decides whether this stands (ADR 0008).
    if (condition?.kind !== 'json') return undefined
    await latest.current.flush()
    await new Promise((done) => setTimeout(done, 0))
    const { state, reason } = latest.current.save
    if (state !== 'refused') return undefined
    refused.current = true
    return sourceProblem(reason) ?? reason
  }
  return (
    <div className={css.setting}>
      <div className={css.settingHead}>
        <span className={css.settingLabel}>{props.label}</span>
        {props.locked ? null : (
          <span className={css.settingActions}>
            {words === undefined ? null : (
              <Button
                label="Remove"
                size="sm"
                variant="ghost"
                onClick={() => {
                  props.onChange(undefined)
                  builder.say('Condition removed', { undo: true })
                }}
              />
            )}
            <Button
              label={words === undefined ? 'Add condition' : 'Edit'}
              size="sm"
              variant="secondary"
              data-edit-skip=""
              onClick={() => setOpen(true)}
            />
          </span>
        )}
      </div>
      <p className={words === undefined ? css.quiet : css.sentence} data-skip-words="">
        {words === undefined ? props.none : `When ${words}`}
      </p>
      {open ? (
        <ConditionDialog
          {...props.dialog}
          model={model}
          fields={props.fields}
          readable={readableFields(model, index)}
          value={props.value}
          onSave={save}
          onClose={() => {
            // A source that the server refused does not stay in the draft.
            if (refused.current) latest.current.undo()
            refused.current = false
            setOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}
interface AssigneeItem extends SearchableItem<{ readonly kind: string }> {}

/** People, groups, teams, and the people that a request itself names (AS-1). */
export function AssigneeField(props: {
  readonly label: string
  readonly value: readonly string[]
  readonly people: People
  readonly model: BuilderModel
  readonly index: number
  readonly locked: boolean
  readonly required?: boolean
  readonly disabledMessage?: string
  readonly description?: string
  readonly onChange: (targets: readonly string[]) => void
}): ReactNode {
  const { directory } = useBuilder()
  const { model, index } = props
  const choices = useMemo<AssigneeItem[]>(
    () => [
      {
        id: 'manager-of:starter',
        label: 'Requester’s manager',
        auxiliaryData: { kind: 'From the request' },
      },
      { id: 'starter', label: 'Requester', auxiliaryData: { kind: 'From the request' } },
      ...model.steps
        .slice(0, index)
        .flatMap((step) => step.fields)
        .filter(
          (field, at, all) =>
            field.control === 'user' && all.findIndex((f) => f.key === field.key) === at
        )
        .map((field) => ({
          id: `field:${field.key}`,
          label: `Person in “${fieldName(field)}”`,
          auxiliaryData: { kind: 'From the request' },
        })),
      ...directory.teams.map((team) => ({
        id: team.target,
        label: team.name,
        auxiliaryData: { kind: 'Team' },
      })),
      ...directory.groups.map((group) => ({
        id: group.target,
        label: group.name,
        auxiliaryData: { kind: 'Group' },
      })),
      ...directory.users.map((user) => ({
        id: user.target,
        label: user.name,
        auxiliaryData: { kind: 'Person' },
      })),
    ],
    [directory, model, index]
  )
  const source = useMemo(
    () => createStaticSource(choices, { keywords: (item) => [item.auxiliaryData?.kind ?? ''] }),
    [choices]
  )
  const known = (target: string): AssigneeItem => {
    const id = /^(starter$|user:|group:|team:|field:|manager-of:)/.test(target)
      ? target
      : `user:${target}`
    return choices.find((entry) => entry.id === id) ?? { id, label: props.people.words(target) }
  }
  return (
    <Tokenizer<AssigneeItem>
      label={props.label}
      isRequired={props.required === true}
      isDisabled={props.locked || props.disabledMessage !== undefined}
      {...(props.disabledMessage === undefined ? {} : { disabledMessage: props.disabledMessage })}
      {...(props.description === undefined ? {} : { description: props.description })}
      placeholder={props.value.length === 0 ? 'Search people, teams and groups' : 'Add'}
      searchSource={source}
      value={props.value.map(known)}
      hasEntriesOnFocus
      minQueryLength={0}
      maxMenuItems={12}
      renderItem={(item) => (
        <span className={css.choice}>
          <span className="truncate">{item.label}</span>
          <span className={css.quiet}>{item.auxiliaryData?.kind}</span>
        </span>
      )}
      {...(props.required === true && props.value.length === 0
        ? { status: { type: 'error' as const, message: 'Nobody would get this step.' } }
        : {})}
      onChange={(items) => props.onChange(items.map((item) => item.id))}
      data-assignees=""
    />
  )
}

/** Who that is today, so that a team or a group is not a black box. */
export function Now({
  targets,
  people,
}: {
  readonly targets: readonly string[]
  readonly people: People
}): ReactNode {
  const lines = targets.flatMap(
    (target): readonly { key: string; words: string; none?: boolean }[] => {
      if (/^(group|team):/.test(target)) {
        const members = people.membersOf(target)
        if (members === undefined)
          return [{ key: target, words: `${people.words(target)}: the members at that time` }]
        if (members.length === 0)
          return [{ key: target, words: `${people.words(target)} has no members now`, none: true }]
        const names = members.slice(0, 5).map((id) => inside(people.words(`user:${id}`)))
        const more = members.length - names.length
        return [
          {
            key: target,
            words: `${count(members.length, 'person', 'people')} now: ${list(more > 0 ? [...names, `${more} more`] : names)}`,
          },
        ]
      }
      if (target === 'manager-of:starter')
        return [{ key: target, words: 'The manager in the directory when the request arrives' }]
      if (target === 'starter') return [{ key: target, words: 'The person who made the request' }]
      if (target.startsWith('field:'))
        return [{ key: target, words: 'The person that the request names there' }]
      return []
    }
  )
  if (lines.length === 0) return null
  return (
    <ul className={css.now} data-assignees-now="">
      {lines.map((line) => (
        <li key={line.key} data-none={line.none === true ? '' : undefined}>
          {line.words}
        </li>
      ))}
    </ul>
  )
}

/** How many must approve (AS-7, ADR 0017): one, everyone or a number. */
export function ApprovalsField(props: {
  readonly value: string
  readonly locked: boolean
  /** What one of several people means here: the one who claims it, or whoever is first. */
  readonly first: string
  readonly onChange: (completion: string) => void
}): ReactNode {
  const needed = positiveMinutes(props.value)
  const mode = props.value === 'all' ? 'all' : needed === undefined ? 'first' : 'count'
  const set = props.onChange
  return (
    <>
      <RadioList
        label="How many must decide"
        isLabelHidden
        size="sm"
        isDisabled={props.locked}
        value={mode}
        onChange={(next: string) => set(next === 'all' ? 'all' : next === 'count' ? '2' : '')}
      >
        <RadioListItem value="first" label="One of them" description={props.first} />
        <RadioListItem
          value="all"
          label="Everyone"
          description="Goes on when every assignee approved."
        />
        <RadioListItem
          value="count"
          label="A number of them"
          description="Goes on after this many approvals."
        />
      </RadioList>
      {mode === 'count' ? (
        <NumberInput
          label="Approvals needed"
          width={140}
          min={1}
          isIntegerOnly
          isWheelEnabled={false}
          isDisabled={props.locked}
          value={needed ?? 2}
          onChange={(value: number) => set(String(Math.max(1, value)))}
        />
      ) : null}
    </>
  )
}

/** A length of time as a number and its unit. */
export function Length(props: {
  readonly label: string
  readonly minutes: string
  readonly locked: boolean
  readonly none: string
  readonly onChange: (minutes: string) => void
}): ReactNode {
  const minutes = positiveMinutes(props.minutes)
  const [picked, setPicked] = useState<TimeUnit | undefined>(undefined)
  const unit = picked ?? unitOf(minutes)
  return (
    <div className={css.length}>
      <NumberInput
        label={props.label}
        min={1}
        placeholder={props.none}
        hasClear
        isWheelEnabled={false}
        isDisabled={props.locked}
        value={minutes === undefined ? null : Math.round(inUnit(minutes, unit) * 100) / 100}
        onChange={(value: number | null) =>
          props.onChange(value === null ? '' : String(minutesFrom(value, unit)))
        }
      />
      <Selector
        label={`${props.label}, unit`}
        isLabelHidden
        isDisabled={props.locked}
        options={[
          { value: 'minutes', label: 'minutes' },
          { value: 'hours', label: 'hours' },
          { value: 'days', label: 'days' },
        ]}
        value={unit}
        onChange={(value: string | null) => {
          const next = (value ?? 'days') as TimeUnit
          setPicked(next)
          // The number stays and its unit changes, as it reads on the screen.
          if (minutes !== undefined)
            props.onChange(String(minutesFrom(inUnit(minutes, unit), next)))
        }}
      />
    </div>
  )
}
