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
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useEffect, useRef, useState } from 'react'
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
  decidesTogether,
  isTakeover,
  positiveMinutes,
  splitList,
} from '../../../../app/builder/model.js'
import { list } from '../../../lib/conditions.js'
import { refuses } from '../../../lib/words.js'
import { PlusIcon, TrashIcon } from '../../../ui/icons.js'
import { Changed, ConflictBox, Inspector, InspectorGroup } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { setOutcomeComment, setOutcomeWay, wayValue } from './acts.js'
import {
  callName,
  callsOf,
  type LabelledFields,
  labelOfOutcome,
  outcomesOf,
  resultWords,
  SEND_BACK,
} from './facts.js'
import { WhoDecides } from './PartsEditor.js'
import type { People } from './problems.js'
import { ApprovalsField, AssigneeField, Length, SkipField } from './StepControls.js'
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
  const divided = step.parts.length > 0
  return (
    <Inspector
      title={stepName(step)}
      note={`Step ${index + 1} of ${model.steps.length}`}
      {...(locked ? {} : { actions: <StepMenu {...shared} onRenamed={props.onRenamed} /> })}
    >
      <Changed place={place} />
      <ConflictBox place={place} />
      <InspectorGroup title="Step">
        <NameField {...shared} focus={props.focusName} onRenamed={props.onRenamed} />
        {index === 0 ? (
          <p className={css.quiet}>
            The requester fills in this step and submits it.
            {props.starters === undefined ? '' : ` Requests can be submitted by ${props.starters}.`}
          </p>
        ) : (
          <SkipField
            label="Skip this step"
            none="Never. Every request goes through it."
            dialog={{ title: `When to skip ${stepName(step)}`, lead: 'Skip this step when' }}
            value={step.skipWhen}
            model={model}
            index={index}
            fields={props.fields}
            locked={locked}
            onChange={(condition) => edit('skip', (held) => (held.skipWhen = condition))}
          />
        )}
      </InspectorGroup>
      {index === 0 ? null : (
        <>
          <InspectorGroup title="Assignees">
            <WhoDecides {...shared} fields={props.fields} people={props.people} />
          </InspectorGroup>
          {divided ? null : (
            <InspectorGroup title="Decision rule">
              <DecisionField {...shared} />
            </InspectorGroup>
          )}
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
            {divided ? (
              <p className={css.quiet}>For each part that has no time of its own.</p>
            ) : null}
            <Times {...shared} people={props.people} />
          </InspectorGroup>
          {/* Nobody claims a step with parts, so nobody can take it over (WF-6). */}
          {divided ? null : (
            <InspectorGroup title="Take over">
              <TakeoverField {...shared} />
            </InspectorGroup>
          )}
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

/** How many must decide (AS-7, ADR 0017). */
function DecisionField(props: PartProps): ReactNode {
  const { step } = props
  const asks = step.fields.filter((field) => splitList(step.editable).includes(field.key))
  return (
    <>
      <ApprovalsField
        value={step.completion}
        locked={props.locked}
        first="The first person to claim it decides for all."
        onChange={(completion) =>
          props.edit('completion', (held) => (held.completion = completion))
        }
      />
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
