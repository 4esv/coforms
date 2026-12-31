// #317, S20, WF-6, ADR 0037: who acts on a step: one group of people, or
// several parts that decide at the same time, each with people, a rule, a
// condition and a time of its own.

import { Button } from '@astryxdesign/core/Button'
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
} from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Tokenizer } from '@astryxdesign/core/Tokenizer'
import { createStaticSource, type SearchableItem } from '@astryxdesign/core/Typeahead'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { fieldName, lists } from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type BuilderPart,
  type BuilderStep,
  NOTHING,
  positiveMinutes,
  splitList,
} from '../../../../app/builder/model.js'
import {
  addPart,
  divideStep,
  movePart,
  nameOfPart,
  partOf,
  removePart,
  renamePart,
  uniteStep,
} from '../../../../app/builder/parts.js'
import { count } from '../../../lib/words.js'
import { PlusIcon } from '../../../ui/icons.js'
import { useName } from '../fields/LiveText.js'
import { useBuilder } from '../state/builder.js'
import { type LabelledFields, partFacts, targetsOf } from './facts.js'
import type { People } from './problems.js'
import { ApprovalsField, AssigneeField, Length, Now, SkipField } from './StepControls.js'
import css from './workflow.module.css'

interface PartsProps {
  readonly step: BuilderStep
  readonly index: number
  readonly model: BuilderModel
  readonly fields: LabelledFields
  readonly people: People
  readonly locked: boolean
  readonly edit: (part: string, change: (step: BuilderStep, model: BuilderModel) => void) => void
}

/** Who acts on a step: people, or parts that each have their own. */
export function WhoDecides(props: PartsProps): ReactNode {
  const { step, locked, people, edit } = props
  const builder = useBuilder()
  const divided = step.parts.length > 0
  return (
    <>
      <RadioList
        label="Who decides"
        isLabelHidden
        size="sm"
        isDisabled={locked}
        value={divided ? 'parts' : 'people'}
        onChange={(next: string) => {
          edit('parts', (held) => {
            if (next === 'parts') divideStep(held)
            else uniteStep(held)
          })
          // The names, conditions and times of the parts went with one press.
          if (next !== 'parts')
            builder.say(`${count(step.parts.length, 'part')} are one group now`, { undo: true })
        }}
        data-who-decides=""
      >
        <RadioListItem
          value="people"
          label="One group of people"
          description="Everyone named here acts on the whole step."
        />
        <RadioListItem
          value="parts"
          label="Several parts side by side"
          description="Each part has its own people. They decide at the same time, and the step goes on when every part approved."
        />
      </RadioList>
      {divided ? (
        <PartList {...props} />
      ) : (
        <>
          <AssigneeField
            {...props}
            label="Who acts on it"
            value={targetsOf(step)}
            required
            onChange={(targets) => edit('targets', (held) => (held.targets = [...targets]))}
          />
          <Now targets={targetsOf(step)} people={people} />
        </>
      )}
    </>
  )
}

function PartList(props: PartsProps): ReactNode {
  const { step, locked, edit, people, fields } = props
  // The part that nobody is named for wants its people first.
  const empty = step.parts.find((part) => part.targets.length === 0)?.key
  const [open, setOpen] = useState<string | undefined>(empty)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another step shows its own parts
  useEffect(() => setOpen(empty), [step.key])
  const facts = partFacts(step, people.words, fields)
  return (
    <>
      <ol className={css.parts} data-parts={step.parts.length}>
        {step.parts.map((part, at) => {
          const said = facts[at]
          const shown = open === part.key
          return (
            <li key={part.key} data-part={part.key}>
              <div className={css.partHead}>
                <button
                  type="button"
                  className={css.partToggle}
                  aria-expanded={shown}
                  onClick={() => setOpen(shown ? undefined : part.key)}
                >
                  <Icon icon={shown ? 'chevronDown' : 'chevronRight'} size="xsm" color="inherit" />
                  <span className={css.partTitle}>
                    <strong className="truncate">{nameOfPart(part)}</strong>
                    <span
                      className={`truncate ${css.quiet}`}
                      data-none={said?.empty === true ? '' : undefined}
                    >
                      {[said?.who, said?.rule].filter((words) => words !== '').join('. ')}
                    </span>
                  </span>
                </button>
                {locked ? null : (
                  <PartMenu
                    step={step}
                    part={part}
                    at={at}
                    edit={edit}
                    onMoved={() => setOpen(undefined)}
                  />
                )}
              </div>
              {shown ? <PartSettings {...props} part={part} onRenamed={setOpen} /> : null}
            </li>
          )
        })}
      </ol>
      {locked ? null : (
        <span>
          <Button
            label="Add part"
            size="sm"
            variant="secondary"
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-add-part=""
            onClick={() => {
              let key = ''
              edit('parts', (held) => {
                key = addPart(held)
              })
              if (key !== '') setOpen(key)
            }}
          />
        </span>
      )}
      <p className={css.quiet}>
        A person who returns the request for changes, or rejects it, decides for the whole step at
        once.
      </p>
    </>
  )
}

function PartMenu(props: {
  readonly step: BuilderStep
  readonly part: BuilderPart
  readonly at: number
  readonly edit: PartsProps['edit']
  readonly onMoved: () => void
}): ReactNode {
  const { step, part, at, edit } = props
  const builder = useBuilder()
  const move = (by: -1 | 1): void => {
    edit('parts', (held) => movePart(held, part.key, by))
    props.onMoved()
  }
  return (
    <DropdownMenu
      button={{
        label: `More for ${nameOfPart(part)}`,
        size: 'sm',
        variant: 'ghost',
        isIconOnly: true,
        icon: <Icon icon="moreHorizontal" size="sm" />,
      }}
      hasChevron={false}
      alignment="end"
      menuWidth={200}
    >
      <DropdownMenuItem label="Move up" isDisabled={at === 0} onClick={() => move(-1)} />
      <DropdownMenuItem
        label="Move down"
        isDisabled={at === step.parts.length - 1}
        onClick={() => move(1)}
      />
      <DropdownMenuDivider />
      <DropdownMenuItem
        label={step.parts.length === 2 ? 'Remove, and keep one group' : 'Remove part'}
        variant="destructive"
        onClick={() => {
          edit('parts', (held) => removePart(held, part.key))
          builder.say(`${nameOfPart(part)} removed`, { undo: true })
        }}
      />
    </DropdownMenu>
  )
}

function PartSettings(
  props: PartsProps & {
    readonly part: BuilderPart
    readonly onRenamed: (key: string) => void
  }
): ReactNode {
  const { step, part, index, model, locked, people, fields } = props
  const edit = (what: string, change: (part: BuilderPart, step: BuilderStep) => void): void =>
    props.edit(`parts/${part.key}/${what}`, (held) => {
      const own = partOf(held, part.key)
      if (own !== undefined) change(own, held)
    })
  const due = positiveMinutes(part.deadlineMinutes) ?? positiveMinutes(step.deadlineMinutes)
  const late = splitList(part.escalationTargets)
  return (
    <div className={css.partBody}>
      <PartName
        part={part}
        locked={locked}
        onRename={(text) => {
          let key = part.key
          edit('name', (_, held) => {
            key = renamePart(held, part.key, text)
          })
          props.onRenamed(key)
        }}
      />
      <AssigneeField
        label="Who decides for it"
        value={part.targets}
        people={people}
        model={model}
        index={index}
        locked={locked}
        required
        onChange={(targets) => edit('targets', (held) => (held.targets = [...targets]))}
      />
      <Now targets={part.targets} people={people} />
      <ApprovalsField
        value={part.completion}
        locked={locked}
        first="Whoever answers first decides for the part."
        onChange={(completion) => edit('completion', (held) => (held.completion = completion))}
      />
      <SkipField
        label="Leave this part out"
        none="Never. Every request asks it."
        dialog={{
          title: `When to leave out ${nameOfPart(part)}`,
          lead: 'Leave this part out when',
        }}
        value={part.skipWhen}
        model={model}
        index={index}
        fields={fields}
        locked={locked}
        onChange={(condition) => edit('skip', (held) => (held.skipWhen = condition))}
      />
      {step.fields.length === 0 ? null : (
        <SeenFields
          step={step}
          part={part}
          locked={locked}
          onChange={(list) => edit('fields', (held) => (held.fields = list))}
        />
      )}
      <Length
        key={`due ${part.key}`}
        label="Due after"
        none={step.deadlineMinutes === '' ? 'No due time' : 'As the step'}
        minutes={part.deadlineMinutes}
        locked={locked}
        onChange={(value) => edit('deadline', (held) => (held.deadlineMinutes = value))}
      />
      <Length
        key={`remind ${part.key}`}
        label="Remind every"
        none={step.reminderMinutes === '' ? 'No reminder' : 'As the step'}
        minutes={part.reminderMinutes}
        locked={locked}
        onChange={(value) => edit('reminder', (held) => (held.reminderMinutes = value))}
      />
      <AssigneeField
        label="When late, also assign"
        value={late}
        people={people}
        model={model}
        index={index}
        locked={locked}
        {...(due === undefined && late.length === 0
          ? { disabledMessage: 'Needs a due time.' }
          : {})}
        onChange={(targets) =>
          edit('escalation', (held) => (held.escalationTargets = targets.join(', ')))
        }
      />
    </div>
  )
}

/** The name settles when the person leaves it, as that of a step does. */
function PartName(props: {
  readonly part: BuilderPart
  readonly locked: boolean
  readonly onRename: (text: string) => void
}): ReactNode {
  const name = nameOfPart(props.part)
  const typed = useName(name, props.part.key)
  const { text } = typed
  const settle = (): void => {
    if (text.trim() === '' || text.trim() === name) {
      typed.settle()
      return
    }
    typed.settle(text)
    props.onRename(text)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears that the focus left the control inside
    <div onBlur={settle}>
      <TextInput
        label="Name of the part"
        value={text}
        isDisabled={props.locked}
        onChange={typed.type}
        onEnter={settle}
        data-part-name=""
      />
    </div>
  )
}

/** The fields that the people of a part see (FM-3). Without a choice they see all that the step shows. */
function SeenFields(props: {
  readonly step: BuilderStep
  readonly part: BuilderPart
  readonly locked: boolean
  readonly onChange: (list: string) => void
}): ReactNode {
  const { step, part } = props
  const choices = useMemo<SearchableItem[]>(
    () =>
      step.fields
        .filter((field) => lists(step.visible, field.key))
        .map((field) => ({ id: field.key, label: fieldName(field) })),
    [step]
  )
  const source = useMemo(() => createStaticSource(choices), [choices])
  const chosen = splitList(part.fields).filter((key) => key !== NOTHING)
  return (
    <Tokenizer<SearchableItem>
      label="Fields they see"
      isDisabled={props.locked}
      description={chosen.length === 0 ? 'Every field that the step shows.' : 'Only these.'}
      placeholder={chosen.length === 0 ? 'Choose some of them' : 'Add'}
      searchSource={source}
      value={chosen.map(
        (key) => choices.find((entry) => entry.id === key) ?? { id: key, label: key }
      )}
      hasEntriesOnFocus
      minQueryLength={0}
      maxMenuItems={30}
      onChange={(items) => props.onChange(items.map((item) => item.id).join(', '))}
      data-part-fields=""
    />
  )
}
