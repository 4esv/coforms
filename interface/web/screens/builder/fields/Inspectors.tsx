// The settings of what is selected on the Fields tab: one field, several, a
// section, or the step with the answers of earlier steps that it shows.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Selector } from '@astryxdesign/core/Selector'
import { Switch } from '@astryxdesign/core/Switch'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useState } from 'react'
import { fieldLabels, fieldName, stepName, stepOf } from '../../../../app/builder/edits.js'
import {
  type BuilderControl,
  type BuilderField,
  type BuilderModel,
  type BuilderRule,
  CHOICE_CONTROLS,
  decidesTogether,
  isBuilderControl,
  optionList,
  type RuleEffect,
  splitList,
  targetsOfStep,
} from '../../../../app/builder/model.js'
import type { JsonValue } from '../../../../app/form.js'
import { count } from '../../../lib/words.js'
import { CodeView } from '../../../ui/code.js'
import { Field } from '../../../ui/form/index.js'
import { CopyIcon, PlusIcon, TrashIcon } from '../../../ui/icons.js'
import { Changed, ConflictBox, Inspector, InspectorGroup } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { CONTROL_NAMES, CONTROLS } from '../state/controls.js'
import { placeOf } from '../state/places.js'
import { fieldsInSection, inOrder, sectionName, sectionTarget } from '../state/sections.js'
import {
  type Access,
  accessOf,
  earlierFields,
  editField,
  homeOf,
  renameEverywhere,
  setAccess,
  setRaw,
  showEarlier,
  usesOf,
} from '../state/shared.js'
import { ConditionEditor } from './ConditionEditor.js'
import { useFieldsTab } from './commands.js'
import css from './fields.module.css'
import { hiddenLater } from './follow.js'
import { LiveText } from './LiveText.js'
import { OptionsEditor } from './OptionsEditor.js'
import { renameOption } from './options.js'
import { firstRow, unrowed } from './rows.js'
import { drawnRule, hidesNothing, ruleWords, writtenRule } from './rules.js'

/** The inspector of what is selected now. */
export function FieldsInspector(): ReactNode {
  const builder = useBuilder()
  const chosen = inOrder(builder.step, builder.fields)
  const [only] = chosen
  if (only !== undefined && chosen.length === 1)
    return <FieldInspector key={builder.identityOf(only.key)} field={only} />
  if (chosen.length > 1) return <ManyInspector fields={chosen} />
  if (builder.section !== undefined) return <SectionInspector section={builder.section} />
  return <StepFieldsInspector />
}

const CAN_DEFAULT: ReadonlySet<BuilderControl> = new Set([
  'text',
  'long-text',
  'number',
  'money',
  'date',
  'select',
  'multi-select',
  'radio',
  'yes-no',
  'checkbox',
  'email',
  'phone',
])

function FieldInspector({ field }: { readonly field: BuilderField }): ReactNode {
  const builder = useBuilder()
  const { commands } = useFieldsTab()
  const { step, may, model, edit } = builder
  const place = placeOf(step.key, field.key)
  const home = homeOf(model, field.key)
  const copy = home !== undefined && home.key !== step.key
  const change = (part: string, act: (held: BuilderField, isHome: boolean) => void): void =>
    edit(`${place}/${part}`, (held) => editField(held, field.key, act))
  const own = (part: string, act: (held: BuilderField) => void): void =>
    change(part, (held, isHome) => {
      if (isHome) act(held)
    })
  const rules = step.rules.filter((rule) => splitList(rule.targets).includes(field.key))
  const uses = usesOf(model, field.key)
  const value = field.raw?.default as JsonValue | undefined
  return (
    <Inspector
      title={fieldName(field)}
      note={
        copy
          ? `${CONTROL_NAMES[field.control]}, asked in ${stepName(home)}`
          : CONTROL_NAMES[field.control]
      }
      actions={
        may.build ? (
          <>
            <IconButton
              label="Duplicate field"
              size="sm"
              variant="ghost"
              icon={<Icon icon={CopyIcon} size="sm" />}
              onClick={commands.duplicate}
            />
            <IconButton
              label="Remove field"
              size="sm"
              variant="ghost"
              icon={<Icon icon={TrashIcon} size="sm" />}
              data-remove-field=""
              onClick={commands.remove}
            />
          </>
        ) : undefined
      }
    >
      <Changed place={place} />
      <ConflictBox place={place} />
      <InspectorGroup title="General">
        <LiveText
          label={field.control === 'static' ? 'Text' : 'Label'}
          name="label"
          value={field.label}
          placeholder="What do you ask?"
          isDisabled={!may.text}
          {...(field.control === 'static' || field.label.length > 60 ? { rows: 3 } : {})}
          onDone={() => commands.settle(field.key)}
          onChange={(label) =>
            change('label', (held) => {
              held.label = label
            })
          }
        />
        {field.control === 'signature' ? (
          <LiveText
            label="Statement"
            description="What the person signs. Without it, the label."
            rows={3}
            value={field.statement ?? ''}
            isDisabled={!may.text}
            onChange={(statement) =>
              change('statement', (held) => {
                held.statement = statement
              })
            }
          />
        ) : null}
        {field.control === 'static' ? null : (
          <LiveText
            label="Help text"
            name="help"
            rows={2}
            placeholder="One line that helps to answer"
            value={typeof field.raw?.help === 'string' ? field.raw.help : ''}
            isDisabled={!may.text}
            maxLength={300}
            onChange={(help) =>
              change('help', (held) =>
                setRaw(held, 'help', help.trim() === '' ? undefined : help.trim())
              )
            }
          />
        )}
        <TypeSelector field={field} isDisabled={!may.build || copy} />
        {field.control === 'money' || field.control === 'repeating' ? (
          <Selector
            label={field.control === 'money' ? 'Currency' : 'Currency of its amounts'}
            width="100%"
            hasSearch
            isDisabled={!may.build}
            value={typeof field.raw?.currency === 'string' ? field.raw.currency : 'none'}
            options={[{ value: 'none', label: 'Not stated' }, ...currencies()]}
            onChange={(currency) =>
              change('currency', (held) =>
                setRaw(
                  held,
                  'currency',
                  currency === null || currency === 'none' ? undefined : currency
                )
              )
            }
          />
        ) : null}
        {field.control === 'static' || copy ? null : (
          <Switch
            label="Required"
            labelPosition="start"
            labelSpacing="spread"
            width="100%"
            value={field.required}
            isDisabled={!may.build}
            data-required-switch=""
            onChange={(required) =>
              own('required', (held) => {
                held.required = required
              })
            }
          />
        )}
      </InspectorGroup>
      {CHOICE_CONTROLS.has(field.control) ? (
        <InspectorGroup title="Options" summary={String(optionList(field).length)}>
          {typeof field.raw?.optionsFrom === 'string' ? (
            <p className={css.sentence}>
              The list comes from the connection {field.raw.optionsFrom}. The options here are used
              when it does not answer.
            </p>
          ) : null}
          <OptionsEditor
            options={optionList(field)}
            isDisabled={!may.text}
            onChange={(options) =>
              change('options', (held) => {
                held.options = options.length === 1 ? `${options[0]}\n` : options.join('\n')
              })
            }
            {...(may.build
              ? {
                  onRename: (from: string, to: string) =>
                    edit(`${place}/options`, (held) => renameOption(held, field.key, from, to)),
                }
              : {})}
          />
        </InspectorGroup>
      ) : null}
      {CAN_DEFAULT.has(field.control) && !copy ? (
        <InspectorGroup
          title="Default value"
          summary={value === undefined ? 'None' : undefined}
          defaultOpen={value !== undefined}
        >
          <div className={css.defaultValue} inert={!may.build}>
            <Field
              field={{
                key: `default-${field.key}`,
                control: field.control,
                label: 'The form starts with',
                options: optionList(field),
                required: false,
                editable: true,
              }}
              value={value}
              onChange={(next) =>
                own('default', (held) =>
                  setRaw(held, 'default', next === '' || next === null ? undefined : next)
                )
              }
            />
          </div>
          {value === undefined || !may.build ? null : (
            <Button
              label="Remove default value"
              size="sm"
              variant="ghost"
              onClick={() => own('default', (held) => setRaw(held, 'default', undefined))}
            />
          )}
        </InspectorGroup>
      ) : null}
      <Rules target={field.key} rules={rules} place={place} isSection={false} />
      <InspectorGroup title="Steps" summary={stepsSummary(model, field.key)}>
        <AccessTable field={field} />
      </InspectorGroup>
      {uses.length === 0 ? null : (
        <InspectorGroup title="Used in" summary={String(uses.length)}>
          <ul className={css.uses}>
            {uses.map((use) => (
              <li key={use}>{use}</li>
            ))}
          </ul>
        </InspectorGroup>
      )}
      <InspectorGroup title="Advanced" defaultOpen={false}>
        <KeyInput field={field} />
        <CodeView
          title="The field in the definition"
          code={JSON.stringify({ ...field.raw, key: field.key }, null, 2)}
          height="short"
        />
      </InspectorGroup>
    </Inspector>
  )
}

/** The currencies by code and name, in the language of the browser. */
let money: readonly { readonly value: string; readonly label: string }[] | undefined
function currencies(): readonly { readonly value: string; readonly label: string }[] {
  if (money !== undefined) return money
  const names = new Intl.DisplayNames(undefined, { type: 'currency' })
  const common = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'MXN', 'INR', 'CNY']
  const all = Intl.supportedValuesOf('currency').filter(
    (code) => !RETIRED.test(names.of(code) ?? '')
  )
  money = [...common, ...all.filter((code) => !common.includes(code))].map((value) => ({
    value,
    label: `${value}, ${names.of(value) ?? value}`,
  }))
  return money
}
/** `Intl` still lists the currencies of the past, with their years. */
const RETIRED = /\d{4}/

/** Who does not get to see an answer is the one thing about its steps that surprises people. */
function stepsSummary(model: BuilderModel, key: string): string {
  const hidden = hiddenLater(model, key)
  return hidden === 0 ? count(model.steps.length, 'step') : `Not shown in ${count(hidden, 'step')}`
}

/** The type of a field. A change says what it does to answers. */
function TypeSelector(props: {
  readonly field: BuilderField
  readonly isDisabled: boolean
}): ReactNode {
  const { field } = props
  const { step, edit, publishedVersion } = useBuilder()
  const groups = [...new Set(CONTROLS.map((entry) => entry.group))]
  return (
    <Selector
      label="Type"
      width="100%"
      hasSearch
      isDisabled={props.isDisabled}
      {...(publishedVersion === undefined
        ? {}
        : { labelTooltip: 'Requests that are open keep the type they started with.' })}
      value={field.control}
      options={groups.map((group) => ({
        type: 'section' as const,
        title: group,
        options: CONTROLS.filter((entry) => entry.group === group).map((entry) => ({
          value: entry.control,
          label: entry.name,
          icon: <Icon icon={entry.icon} size="sm" color="secondary" />,
        })),
      }))}
      onChange={(value) => {
        if (!isBuilderControl(value)) return
        edit(`${placeOf(step.key, field.key)}/control`, (model) =>
          editField(model, field.key, (held) => {
            held.control = value
            if (CHOICE_CONTROLS.has(value) && held.options.trim() === '')
              held.options = 'Option 1\nOption 2'
            if (value === 'static') held.required = false
            // A value of another kind is no default for this one (FM-7).
            setRaw(held, 'default', undefined)
          })
        )
      }}
    />
  )
}

const ACCESS: readonly { readonly value: Access; readonly label: string }[] = [
  { value: 'edit', label: 'Editable' },
  { value: 'read', label: 'Read only' },
  { value: 'hidden', label: 'Not shown' },
]

/** One field over the steps: who sees it, and who may change it (FM-3). */
function AccessTable({ field }: { readonly field: BuilderField }): ReactNode {
  const { model, may, edit, step: open } = useBuilder()
  const home = homeOf(model, field.key)
  const from = home === undefined ? -1 : model.steps.indexOf(home)
  return (
    <div className={css.access}>
      {model.steps.map((step, index) => (
        <div key={step.key} className={css.accessRow} data-access-step={step.key}>
          <span className="truncate" data-strong={step === open ? '' : undefined}>
            {index + 1}. {stepName(step)}
          </span>
          {index < from ? (
            <span className={css.count}>Before it is asked</span>
          ) : (
            <Selector
              label={`${fieldName(field)} in ${stepName(step)}`}
              isLabelHidden
              size="sm"
              variant="ghost"
              isDisabled={!may.build}
              value={accessOf(step, field.key)}
              options={ACCESS.filter(
                (entry) =>
                  entry.value !== 'edit' || (!decidesTogether(step) && field.control !== 'static')
              ).map((entry) => ({ ...entry }))}
              onChange={(value) =>
                edit(`${placeOf(step.key, field.key)}/access`, (held) =>
                  setAccess(held, step.key, field.key, value as Access)
                )
              }
            />
          )}
        </div>
      ))}
    </div>
  )
}

const EFFECTS: readonly { readonly value: RuleEffect; readonly label: string }[] = [
  { value: 'show', label: 'Show when' },
  { value: 'hide', label: 'Hide when' },
  { value: 'require', label: 'Require when' },
  { value: 'lock', label: 'Lock when' },
  { value: 'collapse', label: 'Close when' },
  { value: 'skip', label: 'Skip when' },
]

/** The conditions of a field or a section, in this step (FM-2). */
function Rules(props: {
  readonly target: string
  readonly rules: readonly BuilderRule[]
  readonly place: string
  readonly isSection: boolean
}): ReactNode {
  const { target, rules, place, isSection } = props
  const { step, model, may, edit, say } = useBuilder()
  const [open, setOpen] = useState<number | undefined>(undefined)
  const labels = fieldLabels(model)
  const nameOfSection = (key: string): string =>
    sectionName(step.sections.find((section) => section.key === key) ?? { key })
  const change = (name: string, act: (rules: BuilderRule[]) => BuilderRule[] | undefined): void =>
    edit(`${place}/rules/${name}`, (held) => {
      const own = stepOf(held, step.key)
      if (own !== undefined) own.rules = act(own.rules) ?? own.rules
    })
  const index = model.steps.indexOf(step)
  const start = firstRow(model, index, isSection ? undefined : target)
  const effects = EFFECTS.filter((entry) => isSection || entry.value !== 'collapse')
  /** Change what one rule does or when, in the words that the person sees. */
  const redraw = (name: string, at: number, part: Partial<ReturnType<typeof drawnRule>>): void =>
    edit(`${place}/rules/${name}`, (held) => {
      const own = stepOf(held, step.key)
      const rule = own?.rules[at]
      if (own === undefined || rule === undefined) return
      const { effect, when } = { ...drawnRule(rule), ...part }
      Object.assign(rule, writtenRule(own, rule.targets, effect, when))
    })
  return (
    <InspectorGroup
      title="Conditions"
      summary={rules.length === 0 ? 'None' : String(rules.length)}
      defaultOpen={rules.length > 0}
    >
      {rules.map((rule) => {
        const at = step.rules.indexOf(rule)
        const shown = drawnRule(rule)
        const others = splitList(rule.targets).filter((entry) => entry !== target)
        return (
          <div key={at} className={css.ruleBox} data-rule={at}>
            {open === at ? (
              <>
                <div className={css.ruleHead}>
                  <Selector
                    label="What happens"
                    isLabelHidden
                    size="sm"
                    isDisabled={!may.build}
                    value={shown.effect}
                    options={effects.map((entry) => ({ ...entry }))}
                    onChange={(effect) => redraw('effect', at, { effect: effect as RuleEffect })}
                  />
                  <Button
                    label="Done"
                    size="sm"
                    variant="ghost"
                    onClick={() => setOpen(undefined)}
                  />
                </div>
                <ConditionEditor
                  condition={shown.when}
                  model={model}
                  index={index}
                  {...(isSection ? {} : { about: target })}
                  isDisabled={!may.build}
                  onChange={(when) => redraw('when', at, { when })}
                />
              </>
            ) : (
              <button type="button" className={css.ruleWords} onClick={() => setOpen(at)}>
                {ruleWords(model, step, rule)}
              </button>
            )}
            {hidesNothing(step, rule) && may.build ? (
              <span>
                <Button
                  label="Hide it otherwise"
                  size="sm"
                  variant="secondary"
                  data-hide-otherwise=""
                  onClick={() => redraw('effect', at, {})}
                />
              </span>
            ) : null}
            {others.length === 0 ? null : (
              <p className={css.count}>
                Also for{' '}
                {others
                  .map((entry) =>
                    entry.startsWith('section:')
                      ? nameOfSection(entry.slice('section:'.length))
                      : (labels.get(entry) ?? entry)
                  )
                  .join(', ')}
              </p>
            )}
            {may.build ? (
              <span className={css.ruleRemove}>
                <IconButton
                  label="Remove condition"
                  size="sm"
                  variant="ghost"
                  icon={<Icon icon={TrashIcon} size="sm" />}
                  onClick={() => {
                    setOpen(undefined)
                    change('remove', (list) =>
                      list.flatMap((held, index) => {
                        if (index !== at) return [held]
                        // The rule stays for the others that it names.
                        return others.length === 0 ? [] : [{ ...held, targets: others.join(', ') }]
                      })
                    )
                    say('Condition removed', { undo: true })
                  }}
                />
              </span>
            ) : null}
          </div>
        )
      })}
      {start === undefined && rules.length === 0 ? (
        <p className={css.sentence} data-no-condition="">
          A condition reads the answer to another field. This step has none to read.
        </p>
      ) : may.build && start !== undefined ? (
        <span>
          <Button
            label="Add condition"
            size="sm"
            variant="ghost"
            icon={<Icon icon={PlusIcon} size="sm" />}
            data-add-rule=""
            onClick={() => {
              setOpen(step.rules.length)
              change('add', (list) => [
                ...list,
                {
                  ...writtenRule(step, target, 'show', unrowed(start)),
                  targets: target,
                },
              ])
            }}
          />
        </span>
      ) : null}
    </InspectorGroup>
  )
}

/** The name that the API, the exports and the conditions use. */
function KeyInput({ field }: { readonly field: BuilderField }): ReactNode {
  const { step, edit, may, publishedVersion } = useBuilder()
  const [text, setText] = useState(field.key)
  const [before, setBefore] = useState(field.key)
  if (before !== field.key) {
    setBefore(field.key)
    setText(field.key)
  }
  const commit = (): void => {
    if (text.trim() === '' || text === field.key) setText(field.key)
    else
      edit(`${placeOf(step.key, field.key)}/key`, (model) => [
        field.key,
        renameEverywhere(model, field.key, text),
      ])
  }
  return (
    <TextInput
      label="Key"
      width="100%"
      description={
        publishedVersion === undefined
          ? 'The name of this field in the API and in exports.'
          : 'The name of this field in the API and in exports. Requests that are open keep the old key.'
      }
      value={text}
      isDisabled={!may.build}
      autoComplete="off"
      data-input="key"
      onChange={(next) => setText(next)}
      onBlur={commit}
      onEnter={commit}
    />
  )
}

function ManyInspector({ fields }: { readonly fields: readonly BuilderField[] }): ReactNode {
  const builder = useBuilder()
  const { commands } = useFieldsTab()
  const { may, step } = builder
  const asks = fields.filter((field) => field.control !== 'static')
  const all = asks.length > 0 && asks.every((field) => field.required)
  return (
    <Inspector title={count(fields.length, 'field')} note="Selected together">
      <InspectorGroup title="General">
        <ul className={css.uses}>
          {fields.map((field) => (
            <li key={field.key} className="truncate">
              {fieldName(field)}
            </li>
          ))}
        </ul>
        <Switch
          label="Required"
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
          value={all}
          isDisabled={!may.build}
          onChange={commands.required}
        />
        {step.sections.length < 2 ? null : (
          <Selector
            label="Section"
            width="100%"
            isDisabled={!may.build}
            placeholder="Different sections"
            value={
              fields.every((field) => field.section === fields[0]?.section)
                ? fields[0]?.section
                : undefined
            }
            options={step.sections.map((section) => ({
              value: section.key,
              label: sectionName(section),
            }))}
            onChange={(section) =>
              section !== null &&
              commands.place(
                fields.map((field) => field.key),
                { section }
              )
            }
          />
        )}
      </InspectorGroup>
      {may.build ? (
        <InspectorGroup title="Actions">
          <div className={css.buttons}>
            <Button label="Move up" size="sm" onClick={() => commands.move(-1)} />
            <Button label="Move down" size="sm" onClick={() => commands.move(1)} />
            <Button label="Duplicate" size="sm" onClick={commands.duplicate} />
            <Button
              label={`Remove ${count(fields.length, 'field')}`}
              size="sm"
              onClick={commands.remove}
            />
          </div>
        </InspectorGroup>
      ) : null}
    </Inspector>
  )
}

function SectionInspector({ section: key }: { readonly section: string }): ReactNode {
  const builder = useBuilder()
  const { commands } = useFieldsTab()
  const { step, may, edit } = builder
  const section = step.sections.find((entry) => entry.key === key)
  const held = sectionName(section ?? { key })
  const [name, setName] = useState(held)
  const [before, setBefore] = useState(held)
  if (before !== held) {
    setBefore(held)
    setName(held)
  }
  if (section === undefined) return null
  const inside = fieldsInSection(step, key)
  const place = placeOf(step.key)
  const commit = (): void => commands.renameSection(key, name)
  return (
    <Inspector title={held} note={`Section, ${count(inside.length, 'field')}`}>
      <InspectorGroup title="General">
        <TextInput
          label="Name"
          width="100%"
          value={name}
          isDisabled={!may.build}
          autoComplete="off"
          data-input="section"
          onChange={(next) => setName(next)}
          onBlur={commit}
          onEnter={commit}
        />
        <Switch
          label="Closed at first"
          description="People open it when they need it."
          labelPosition="start"
          labelSpacing="spread"
          width="100%"
          value={section.collapsed}
          isDisabled={!may.build}
          onChange={(collapsed) =>
            edit(`${place}/sections/${key}/collapsed`, (model) => {
              const held = stepOf(model, step.key)?.sections.find((entry) => entry.key === key)
              if (held !== undefined) held.collapsed = collapsed
            })
          }
        />
      </InspectorGroup>
      <Rules
        target={sectionTarget(key)}
        rules={step.rules.filter((rule) => splitList(rule.targets).includes(sectionTarget(key)))}
        place={`${place}/sections/${key}`}
        isSection
      />
      {may.build ? (
        <InspectorGroup title="Actions">
          <div className={css.buttons}>
            <Button label="Move up" size="sm" onClick={() => commands.move(-1)} />
            <Button label="Move down" size="sm" onClick={() => commands.move(1)} />
            <Button
              label="Remove section only"
              size="sm"
              onClick={() => commands.removeSection(key, false)}
            />
            {inside.length === 0 ? null : (
              <Button
                label={`Remove with ${count(inside.length, 'field')}`}
                size="sm"
                onClick={() => commands.removeSection(key, true)}
              />
            )}
          </div>
        </InspectorGroup>
      ) : null}
    </Inspector>
  )
}

/** Nothing is selected: what this step asks, and which earlier answers its people see. */
function StepFieldsInspector(): ReactNode {
  const builder = useBuilder()
  const { step, model, may, edit } = builder
  const place = placeOf(step.key)
  const earlier = earlierFields(model, step.key)
  const asks = step.fields.filter((field) => field.control !== 'static')
  const required = asks.filter((field) => field.required).length
  const hidden = earlier
    .flatMap((entry) => entry.fields)
    .filter((field) => accessOf(step, field.key) === 'hidden').length
  return (
    <Inspector
      title={stepName(step)}
      note={`Step ${builder.stepIndex + 1} of ${model.steps.length}`}
    >
      <Changed place={place} />
      <ConflictBox place={place} />
      <InspectorGroup title="This step">
        <dl className={css.facts}>
          <div>
            <dt>Assigned to</dt>
            <dd>{targetsOfStep(step).map(builder.targetWords).join(', ') || 'Nobody'}</dd>
          </div>
          <div>
            <dt>Fields</dt>
            <dd>
              {asks.length}
              {required === 0 ? '' : `, ${required} required`}
            </dd>
          </div>
          <div>
            <dt>Sections</dt>
            <dd>{step.sections.length === 0 ? 'None' : step.sections.length}</dd>
          </div>
        </dl>
        <p className={css.count}>
          {may.text ? 'Select a field to change it. ' : 'Select a field to read its settings. '}
          Assignees, outcomes and times are under Workflow.
        </p>
      </InspectorGroup>
      {earlier.length === 0 ? null : (
        <InspectorGroup
          title="Answers of earlier steps"
          summary={hidden === 0 ? 'All shown' : `${hidden} not shown`}
        >
          {hidden > 0 && may.build ? (
            <span>
              <Button
                label={`Show all ${count(hidden, 'answer')}`}
                size="sm"
                data-show-earlier=""
                onClick={() => edit(`${place}/earlier`, (held) => showEarlier(held, step.key))}
              />
            </span>
          ) : null}
          {earlier.map(({ step: from, fields }) => (
            <div key={from.key} className={css.access}>
              <span className={css.count}>{stepName(from)}</span>
              {fields.map((field) => (
                <div key={field.key} className={css.accessRow}>
                  <span className="truncate" title={fieldName(field)}>
                    {fieldName(field)}
                  </span>
                  <Selector
                    label={`${fieldName(field)} in this step`}
                    isLabelHidden
                    size="sm"
                    variant="ghost"
                    isDisabled={!may.build}
                    value={accessOf(step, field.key)}
                    options={ACCESS.filter(
                      (entry) => entry.value !== 'edit' || !decidesTogether(step)
                    ).map((entry) => ({ ...entry }))}
                    onChange={(value) =>
                      edit(`${place}/access/${field.key}`, (held) =>
                        setAccess(held, step.key, field.key, value as Access)
                      )
                    }
                  />
                </div>
              ))}
            </div>
          ))}
        </InspectorGroup>
      )}
    </Inspector>
  )
}
