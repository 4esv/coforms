// WF-1, WF-2, AS-1, AS-3, AS-7, SE-3, SE-4, SE-7: the settings of one step.
// Each group answers one question about it, in the order people ask them.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Tokenizer } from '@astryxdesign/core/Tokenizer'
import { createStaticSource, type SearchableItem } from '@astryxdesign/core/Typeahead'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  copyStep,
  fieldName,
  labelOutcome,
  moveStep,
  outcomeFrom,
  removeOutcome,
  removeStep,
  renameOutcome,
  renameStep,
  stepName,
  stepOf,
} from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type BuilderStep,
  type Condition,
  decidesTogether,
  isTakeover,
  positiveMinutes,
  splitList,
} from '../../../../app/builder/model.js'
import { list } from '../../../lib/conditions.js'
import { count, refuses } from '../../../lib/words.js'
import { PlusIcon, TrashIcon } from '../../../ui/icons.js'
import { ConflictBox, Inspector, InspectorGroup } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { setOutcomeComment, setOutcomeWay, wayValue } from './acts.js'
import { ConditionDialog } from './ConditionDialog.js'
import { readableFields, sourceProblem } from './condition.js'
import {
  callName,
  callsOf,
  inside,
  inUnit,
  type LabelledFields,
  labelOfOutcome,
  minutesFrom,
  outcomesOf,
  resultWords,
  SEND_BACK,
  skipWords,
  type TimeUnit,
  targetsOf,
  unitOf,
} from './facts.js'
import type { People } from './problems.js'
import css from './workflow.module.css'

export interface InspectorProps {
  readonly fields: LabelledFields
  readonly people: People
  /** Who may submit, in words; undefined when this person may not read it. */
  readonly starters: string | undefined
  /** The outcomes that the people of the step have not been given yet, in words. */
  readonly missing: readonly string[]
  readonly onGive: () => Promise<void>
  /** Counts up when the name should take the focus: after a step was added or opened. */
  readonly focusName: number
  /** The step has another key after a rename. */
  readonly onRenamed: (key: string) => void
}

export function StepInspector(props: InspectorProps): ReactNode {
  const builder = useBuilder()
  const { model, step, stepIndex: index } = builder
  const place = `step:${step.key}`
  const locked = !builder.may.build
  const edit = (part: string, change: (step: BuilderStep, model: BuilderModel) => void): void =>
    builder.edit(`${place}/${part}`, (next) => {
      const held = stepOf(next, step.key)
      if (held !== undefined) change(held, next)
    })
  const shared = { step, index, model, locked, edit }
  return (
    <Inspector
      title={stepName(step)}
      note={`Step ${index + 1} of ${model.steps.length}`}
      {...(locked ? {} : { actions: <StepMenu {...shared} onRenamed={props.onRenamed} /> })}
    >
      <ConflictBox place={place} />
      <InspectorGroup title="Step">
        <NameField {...shared} focus={props.focusName} onRenamed={props.onRenamed} />
        {index === 0 ? (
          <p className={css.quiet}>
            The requester fills in this step and submits it.
            {props.starters === undefined ? '' : ` Requests can be submitted by ${props.starters}.`}
          </p>
        ) : (
          <SkipField {...shared} fields={props.fields} />
        )}
      </InspectorGroup>
      {index === 0 ? null : (
        <>
          <InspectorGroup title="Assignees">
            <AssigneeField
              {...shared}
              label="Who acts on it"
              value={targetsOf(step)}
              people={props.people}
              required
              onChange={(targets) => edit('targets', (held) => (held.targets = [...targets]))}
            />
            <Now targets={targetsOf(step)} people={props.people} />
          </InspectorGroup>
          <InspectorGroup title="Decision rule">
            <DecisionField {...shared} />
          </InspectorGroup>
          <InspectorGroup title="Outcomes">
            {props.missing.length === 0 ? null : (
              <Banner
                status="warning"
                title="The assignees have no permission to decide"
                description={`They need permission for ${list(props.missing)}.`}
                {...(builder.may.grant ? { endContent: <Give onGive={props.onGive} /> } : {})}
              />
            )}
            <Outcomes {...shared} />
            <Selector
              label="Who reads the comment of a decision"
              isDisabled={shared.locked}
              value={step.commentReaders === '' ? 'everyone' : step.commentReaders}
              options={[
                { value: 'everyone', label: 'Everybody on the request' },
                { value: 'deciders', label: 'Only the people who decide' },
              ]}
              onChange={(value: string | null) =>
                shared.edit('comment readers', (held) => {
                  held.commentReaders = value === 'deciders' ? 'deciders' : ''
                })
              }
            />
          </InspectorGroup>
          <InspectorGroup title="Time">
            <Times {...shared} people={props.people} />
          </InspectorGroup>
          <InspectorGroup title="Take over">
            <TakeoverField {...shared} />
          </InspectorGroup>
        </>
      )}
      <Calls step={step} />
    </Inspector>
  )
}

interface PartProps {
  readonly step: BuilderStep
  readonly index: number
  readonly model: BuilderModel
  readonly locked: boolean
  readonly edit: (part: string, change: (step: BuilderStep, model: BuilderModel) => void) => void
}

function Give({ onGive }: { readonly onGive: () => Promise<void> }): ReactNode {
  const [running, setRunning] = useState(false)
  return (
    <Button
      label="Give permission"
      size="sm"
      isLoading={running}
      onClick={() => {
        setRunning(true)
        void onGive().finally(() => setRunning(false))
      }}
    />
  )
}

/** Order, copy and removal: what changes the row of steps and not the step. */
function StepMenu(props: PartProps & { readonly onRenamed: (key: string) => void }): ReactNode {
  const { step, index, model } = props
  const builder = useBuilder()
  const last = index === model.steps.length - 1
  return (
    <DropdownMenu
      button={{
        label: 'More',
        size: 'sm',
        variant: 'ghost',
        isIconOnly: true,
        icon: <Icon icon="moreHorizontal" size="sm" />,
      }}
      hasChevron={false}
      alignment="end"
      menuWidth={200}
    >
      <DropdownMenuItem
        label="Move up"
        isDisabled={index < 2}
        onClick={() => props.edit('order', (_, next) => moveStep(next, step.key, index - 1))}
      />
      <DropdownMenuItem
        label="Move down"
        isDisabled={index === 0 || last}
        onClick={() => props.edit('order', (_, next) => moveStep(next, step.key, index + 1))}
      />
      <DropdownMenuItem
        label="Duplicate"
        onClick={() => {
          let key = ''
          props.edit('copy', (_, next) => {
            key = copyStep(next, step.key)
            const copy = stepOf(next, key)
            if (typeof copy?.raw?.label === 'string') {
              copy.raw = { ...copy.raw, label: `${copy.raw.label} (copy)` }
            }
          })
          if (key !== '') builder.select(key)
        }}
      />
      <DropdownMenuDivider />
      <DropdownMenuItem
        label="Delete step"
        variant="destructive"
        isDisabled={index === 0}
        onClick={() => {
          const beside = model.steps[index - 1]?.key
          props.edit('remove', (_, next) => removeStep(next, step.key))
          if (beside !== undefined) builder.select(beside)
        }}
      />
    </DropdownMenu>
  )
}

/** The name, which becomes the key that the API and the history use. It changes when the person leaves it. */
function NameField(
  props: PartProps & { readonly focus: number; readonly onRenamed: (key: string) => void }
): ReactNode {
  const { step } = props
  const name = stepName(step)
  const [text, setText] = useState(name)
  const input = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another step has another name
  useEffect(() => setText(name), [step.key, name])
  useEffect(() => {
    if (props.focus === 0) return
    const field = input.current?.querySelector('input')
    field?.focus()
    field?.select()
  }, [props.focus])
  const settle = (): void => {
    if (text.trim() === '' || text.trim() === name) {
      setText(name)
      return
    }
    let key = step.key
    props.edit('name', (_, next) => {
      key = renameStep(next, step.key, text.trim())
    })
    props.onRenamed(key)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears that the focus left the control inside
    <div ref={input} onBlur={settle}>
      <TextInput
        label="Name"
        value={text}
        isDisabled={props.locked}
        onChange={(next) => setText(next)}
        onEnter={settle}
        data-step-name=""
      />
    </div>
  )
}

/** When the step is passed over (WF-1, S05). */
function SkipField(props: PartProps & { readonly fields: LabelledFields }): ReactNode {
  const { step, index, model } = props
  const builder = useBuilder()
  const latest = useRef(builder)
  latest.current = builder
  const [open, setOpen] = useState(false)
  const refused = useRef(false)
  const words = skipWords(step, props.fields)
  const save = async (condition: Condition | undefined): Promise<string | undefined> => {
    props.edit('skip', (held) => (held.skipWhen = condition))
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
        <span className={css.settingLabel}>Skip this step</span>
        {props.locked ? null : (
          <span className={css.settingActions}>
            {words === undefined ? null : (
              <Button
                label="Remove"
                size="sm"
                variant="ghost"
                onClick={() => props.edit('skip', (held) => (held.skipWhen = undefined))}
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
        {words === undefined ? 'Never. Every request goes through it.' : `When ${words}`}
      </p>
      {open ? (
        <ConditionDialog
          title={`When to skip ${stepName(step)}`}
          lead="Skip this step when"
          model={model}
          fields={props.fields}
          readable={readableFields(model, index)}
          value={step.skipWhen}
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
function AssigneeField(props: {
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
function Now({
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

/** How many must decide (AS-7, ADR 0017). */
function DecisionField(props: PartProps): ReactNode {
  const { step } = props
  const needed = positiveMinutes(step.completion)
  const mode = step.completion === 'all' ? 'all' : needed === undefined ? 'first' : 'count'
  const asks = step.fields.filter((field) => splitList(step.editable).includes(field.key))
  const set = (completion: string): void =>
    props.edit('completion', (held) => (held.completion = completion))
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
        <RadioListItem
          value="first"
          label="One of them"
          description="The first person to claim it decides for all."
        />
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
      {decidesTogether(step) && step.fields.length > 0 ? (
        <p className={css.quiet}>
          People who decide together fill in no fields and sign nothing in this step.
        </p>
      ) : asks.length > 0 && !decidesTogether(step) ? (
        <p className={css.quiet}>
          Asks for {list(asks.slice(0, 3).map((field) => `“${fieldName(field)}”`))}
          {asks.length > 3 ? ` and ${asks.length - 3} more` : ''}. That needs one person.
        </p>
      ) : null}
    </>
  )
}

const COMMON: readonly { readonly outcome: string; readonly label: string }[] = [
  { outcome: 'approve', label: 'Approve' },
  { outcome: 'reject', label: 'Reject' },
  { outcome: SEND_BACK, label: 'Return for changes' },
]

/** What the assignee can choose, and where each choice leads (WF-2, WF-3, ADR 0018). */
function Outcomes(props: PartProps): ReactNode {
  const { step, index, model, locked } = props
  const [naming, setNaming] = useState<string | undefined>(undefined)
  const held = splitList(step.outcomes)
  const results = new Set(['rejected'])
  for (const entry of model.steps)
    for (const way of Object.values(entry.transitions))
      if (way.end !== undefined) results.add(way.end)
  const next = model.steps[index + 1]
  const name = (entry: BuilderStep): string =>
    `${model.steps.indexOf(entry) + 1}. ${stepName(entry)}`
  const destinations = [
    {
      type: 'section' as const,
      title: 'Goes on',
      options: [
        {
          value: 'next',
          label:
            next === undefined
              ? 'Request is completed'
              : next.skipWhen === undefined
                ? `Next: ${stepName(next)}`
                : 'Next step that applies',
        },
        ...(next?.skipWhen === undefined
          ? []
          : [{ value: `step:${next.key}`, label: `${name(next)}, never skipped` }]),
        ...model.steps
          .slice(index + 2)
          .map((entry) => ({ value: `step:${entry.key}`, label: name(entry) })),
      ],
    },
    ...(index > 1
      ? [
          {
            type: 'section' as const,
            title: 'Goes back',
            options: model.steps
              .slice(0, index)
              .map((entry) => ({ value: `step:${entry.key}`, label: name(entry) })),
          },
        ]
      : []),
    {
      type: 'section' as const,
      title: 'Ends the request',
      options: [...results].map((result) => ({
        value: `end:${result}`,
        label: `Ends as ${resultWords(result)}`,
      })),
    },
  ]
  const add = (outcome: string, name = ''): void =>
    props.edit('outcomes', (entry) => {
      entry.outcomes = [...splitList(entry.outcomes), outcome].join(', ')
      if (name.trim() !== '') labelOutcome(entry, outcome, name)
      if (refuses(outcome)) entry.transitions[outcome] = { end: 'rejected', comment: 'required' }
    })
  const addNamed = (): void => {
    const key = outcomeFrom(naming ?? '', held)
    if (key !== '') add(key, naming ?? '')
    setNaming(undefined)
  }
  return (
    <>
      <ul className={css.outcomes}>
        {outcomesOf(model, index).map(({ outcome, label, way, comment }) => (
          <li key={outcome} data-outcome-setting={outcome}>
            <div className={css.outcomeHead}>
              <OutcomeName
                outcome={outcome}
                label={label}
                locked={locked}
                onRename={(text) =>
                  props.edit('outcomes', (entry) =>
                    // What every form knows keeps its key; only its words change.
                    COMMON.some((known) => known.outcome === outcome)
                      ? labelOutcome(entry, outcome, text)
                      : renameOutcome(entry, outcome, text)
                  )
                }
              />
              {locked || held.length < 2 ? null : (
                <IconButton
                  label={`Remove ${label}`}
                  size="sm"
                  variant="ghost"
                  icon={<Icon icon={TrashIcon} size="sm" />}
                  onClick={() => props.edit('outcomes', (entry) => removeOutcome(entry, outcome))}
                />
              )}
            </div>
            {way.kind === 'any-earlier' ? (
              <p className={css.quiet}>
                Goes back to an earlier step that the assignee chooses, with a comment.
              </p>
            ) : (
              <>
                <Selector
                  label={`Where ${label} leads`}
                  isLabelHidden
                  size="sm"
                  isDisabled={locked}
                  options={destinations}
                  {...(way.kind === 'lost' ? {} : { value: wayValue(model, index, outcome) })}
                  placeholder="Choose where it leads"
                  {...(way.kind === 'lost'
                    ? { status: { type: 'error' as const, message: 'The step it led to is gone.' } }
                    : {})}
                  onChange={(value: string | null) => {
                    if (value !== null)
                      props.edit('ways', (entry) => setOutcomeWay(entry, outcome, value))
                  }}
                />
                <CheckboxInput
                  label="Requires a comment"
                  size="sm"
                  value={comment}
                  isDisabled={locked || way.kind === 'back'}
                  onChange={(on) =>
                    props.edit('ways', (entry) => setOutcomeComment(entry, outcome, on))
                  }
                />
              </>
            )}
          </li>
        ))}
      </ul>
      {locked ? null : naming === undefined ? (
        <DropdownMenu
          button={{
            label: 'Add outcome',
            size: 'sm',
            variant: 'secondary',
            icon: <Icon icon={PlusIcon} size="sm" />,
          }}
          hasChevron={false}
          menuWidth={220}
        >
          {COMMON.filter((entry) => !held.includes(entry.outcome)).map((entry) => (
            <DropdownMenuItem
              key={entry.outcome}
              label={entry.label}
              onClick={() => add(entry.outcome)}
            />
          ))}
          <DropdownMenuItem label="Another outcome" onClick={() => setNaming('')} />
        </DropdownMenu>
      ) : (
        <div className={css.inline}>
          <TextInput
            label="Name of the outcome"
            placeholder="Approve with conditions"
            value={naming}
            hasAutoFocus
            onChange={(text) => setNaming(text)}
            onEnter={addNamed}
          />
          <Button label="Add" size="md" onClick={addNamed} isDisabled={naming.trim() === ''} />
        </div>
      )}
    </>
  )
}

function OutcomeName(props: {
  readonly outcome: string
  readonly label: string
  readonly locked: boolean
  readonly onRename: (text: string) => void
}): ReactNode {
  const [text, setText] = useState(props.label)
  useEffect(() => setText(props.label), [props.label])
  if (props.locked) return <span className={css.settingLabel}>{props.label}</span>
  const settle = (): void => {
    if (text.trim() === '') setText(props.label)
    else if (text.trim() !== props.label) props.onRename(text)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears that the focus left the control inside
    <div className={css.grow} onBlur={settle}>
      <TextInput
        label="Name of the outcome"
        isLabelHidden
        size="sm"
        value={text}
        onChange={(next) => setText(next)}
        onEnter={settle}
      />
    </div>
  )
}

/** A length of time as a number and its unit. */
function Length(props: {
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

function Times(props: PartProps & { readonly people: People }): ReactNode {
  const { step } = props
  const due = positiveMinutes(step.deadlineMinutes)
  const late = splitList(step.escalationTargets)
  return (
    <>
      <Length
        key={`due ${step.key}`}
        label="Due after"
        none="No due time"
        minutes={step.deadlineMinutes}
        locked={props.locked}
        onChange={(value) => props.edit('deadline', (held) => (held.deadlineMinutes = value))}
      />
      <Length
        key={`remind ${step.key}`}
        label="Remind every"
        none="No reminder"
        minutes={step.reminderMinutes}
        locked={props.locked}
        onChange={(value) => props.edit('reminder', (held) => (held.reminderMinutes = value))}
      />
      <AssigneeField
        {...props}
        label="When late, also assign"
        value={late}
        {...(due === undefined && late.length === 0
          ? { disabledMessage: 'Needs a due time.' }
          : { description: 'They get an email and can decide too. Nobody loses the step.' })}
        onChange={(targets) =>
          props.edit('escalation', (held) => (held.escalationTargets = targets.join(', ')))
        }
      />
    </>
  )
}

function TakeoverField(props: PartProps): ReactNode {
  const { step } = props
  return (
    <>
      <Selector
        label="Another assignee can take a claimed step"
        isDisabled={props.locked}
        value={step.takeover === '' ? 'never' : step.takeover}
        options={[
          { value: 'never', label: 'Never' },
          { value: 'after-idle', label: 'After a time without activity' },
          { value: 'always', label: 'At any time' },
        ]}
        onChange={(value: string | null) =>
          props.edit('takeover', (held) => {
            if (isTakeover(value)) held.takeover = value
            if (value === 'after-idle' && held.idleMinutes === '') held.idleMinutes = '240'
          })
        }
      />
      {step.takeover === 'after-idle' ? (
        <Length
          key={`idle ${step.key}`}
          label="Time without activity"
          none="1 hour"
          minutes={step.idleMinutes}
          locked={props.locked}
          onChange={(value) => props.edit('idle', (held) => (held.idleMinutes = value))}
        />
      ) : null}
    </>
  )
}

/** The connection calls that the definition holds. They are set in the source, so here they are read. */
function Calls({ step }: { readonly step: BuilderStep }): ReactNode {
  const calls = callsOf(step)
  if (calls.length === 0) return null
  return (
    <InspectorGroup title="When completed">
      <ul className={css.now}>
        {calls.map((call) => (
          <li key={call.operation}>
            Calls {callName(call.operation)}
            {call.outcomes.length === 0
              ? ''
              : ` on ${list(
                  call.outcomes.map((outcome) => labelOfOutcome(step, outcome)),
                  'or'
                )}`}
          </li>
        ))}
      </ul>
    </InspectorGroup>
  )
}
