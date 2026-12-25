// Issue #264, #294, FM-1, FM-2, FM-3, ID-3, WF-1, WF-5, AS-1, AS-3, AS-7,
// SE-3, SE-4, AC-4: the settings of what is selected: a field, its step or the
// whole form. Beside the canvas on a wide screen, a sheet over its lower half
// on a phone. The common settings are open; each other group names its value.

import { type Child, ply } from '../ui.js'
import { renderCalls, renderOptionsFrom } from './calls.js'
import { CONTROL_WORDS } from './canvas.js'
import { renderCondition } from './conditions.js'
import { el, press } from './dom.js'
import {
  defaultCondition,
  fieldLabels,
  fieldName,
  fieldOf,
  lists,
  outcomeFrom,
  outcomeWords,
  removeOutcome,
  removeStep,
  renameField,
  renameOutcome,
  renameStep,
  setListed,
  stepName,
  stepOf,
  unsureReads,
  wordsOf,
} from './edits.js'
import { grantOutcome, grantsOfStep } from './grants.js'
import {
  BUILDER_CONTROLS,
  type BuilderField,
  type BuilderRule,
  type BuilderStep,
  CHOICE_CONTROLS,
  conditionText,
  decidesTogether,
  isBuilderControl,
  isRuleEffect,
  isTakeover,
  type RuleEffect,
  splitList,
  type Transition,
  targetsOfStep,
} from './model.js'
import {
  type Builder,
  check,
  completionWords,
  conflictBoxes,
  input,
  messageOf,
  type PanelTab,
  placeOf,
  row,
  select,
  targetWords,
  whoActs,
} from './state.js'

export function renderPanel(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const field = builder.field === undefined ? undefined : fieldOf(step, builder.field)
  const tab: PanelTab = builder.tab === 'field' && field === undefined ? 'step' : builder.tab
  const tabs: readonly (readonly [PanelTab, string])[] = [
    ['field', 'Field'],
    ['step', 'Step'],
    ['flow', 'Form'],
  ]
  return el(
    'aside',
    {
      class: `b-panel${builder.sheet ? ' is-open' : ''}`,
      key: 'panel',
      dataset: { panel: tab },
      aria: { label: 'Settings' },
    },
    el(
      'header',
      { class: 'b-panel-head', key: 'head' },
      tabs.map(([key, label]) =>
        el(
          'button',
          {
            type: 'button',
            class: 'tab',
            key,
            disabled: key === 'field' && field === undefined,
            dataset: { panelTab: key },
            aria: { pressed: key === tab },
            onClick: () => {
              builder.tab = key
              builder.render()
            },
          },
          label
        )
      ),
      press({
        label: 'Close the settings',
        icon: 'down',
        iconOnly: true,
        kind: 'quiet',
        class: 'b-narrow',
        dataset: { closePanel: '' },
        onClick: () => {
          builder.sheet = false
          builder.render()
        },
      })
    ),
    tab === 'field' && field !== undefined
      ? renderFieldTab(builder, step, field)
      : tab === 'flow'
        ? renderFlowTab(builder)
        : renderStepTab(builder, step, index)
  )
}

/** Change the step on the canvas. */
function changeStep(
  builder: Builder,
  step: BuilderStep,
  what: string,
  mutate: (held: BuilderStep) => void,
  typing = false
): void {
  builder.edit(
    `${placeOf(step.key)}/${what}`,
    (model) => {
      const held = stepOf(model, step.key)
      if (held !== undefined) mutate(held)
    },
    typing
  )
}

function group(
  key: string,
  title: string,
  value: string,
  open: boolean,
  ...children: Child[]
): HTMLElement {
  return el(
    'details',
    { class: 'b-group-box', key: `group ${key}`, open, dataset: { group: key } },
    el(
      'summary',
      {},
      el('span', { class: 'b-group-title' }, title),
      el('span', { class: 'small muted' }, value)
    ),
    el('div', { class: 'b-group-body' }, children)
  )
}

// ---- The field -------------------------------------------------------------

function renderFieldTab(builder: Builder, step: BuilderStep, field: BuilderField): HTMLElement {
  const place = placeOf(step.key, field.key)
  const disabled = !builder.build
  const change = (what: string, mutate: (held: BuilderField) => void, typing = false): void =>
    builder.edit(
      `${place}/${what}`,
      (model) => {
        const held = fieldOf(stepOf(model, step.key), field.key)
        if (held !== undefined) mutate(held)
      },
      typing
    )
  const filled = field.raw?.valueFrom
  return el(
    'div',
    { class: 'b-panel-body', key: `field ${builder.identity.get(place) ?? place}` },
    el('h2', { class: 'b-panel-title' }, fieldName(field)),
    row(
      'Type',
      select({
        value: field.control,
        where: `${place}/control`,
        dataset: { fieldControl: '' },
        disabled,
        choices: BUILDER_CONTROLS.map((control) => [control, CONTROL_WORDS[control]] as const),
        onPick: (value) =>
          change('control', (held) => {
            if (!isBuilderControl(value)) return
            held.control = value
            if (CHOICE_CONTROLS.has(value) && held.options === '')
              held.options = 'Option 1\nOption 2'
          }),
      })
    ),
    CHOICE_CONTROLS.has(field.control) ? renderOptionsFrom(builder, step, field) : null,
    CHOICE_CONTROLS.has(field.control)
      ? row(
          'Options, one on each line',
          el('textarea', {
            value: field.options,
            rows: 4,
            dataset: { fieldOptions: '', field: `${place}/options` },
            onInput: (event) => {
              const text = (event.currentTarget as HTMLTextAreaElement).value
              // One line is one option, whatever commas it holds.
              const lines = text.includes('\n') ? text : `${text}\n`
              change('options', (held) => (held.options = lines), true)
            },
          })
        )
      : null,
    field.control === 'signature'
      ? row(
          'What the person signs',
          el('textarea', {
            value: field.statement ?? '',
            rows: 2,
            maxLength: 500,
            placeholder: 'I approve this request',
            dataset: { fieldStatement: '', field: `${place}/statement` },
            onInput: (event) => {
              const text = (event.currentTarget as HTMLTextAreaElement).value
              change('statement', (held) => (held.statement = text), true)
            },
          })
        )
      : null,
    field.control === 'static'
      ? null
      : check({
          checked: field.required,
          label: 'Must be answered',
          where: `${place}/required`,
          dataset: { fieldRequired: '' },
          disabled,
          onPick: (on) => change('required', (held) => (held.required = on)),
        }),
    check({
      checked: lists(step.visible, field.key),
      label: 'Shown at this step',
      where: `${place}/visible`,
      dataset: { fieldVisible: '' },
      disabled,
      onPick: (on) =>
        changeStep(builder, step, 'visible', (held) => {
          held.visible = setListed(held, held.visible, field.key, on)
        }),
    }),
    decidesTogether(step)
      ? el(
          'p',
          { class: 'hint' },
          'Several people decide this step, so nobody changes a field here.'
        )
      : check({
          checked: lists(step.editable, field.key),
          label: 'Can be changed at this step',
          where: `${place}/editable`,
          dataset: { fieldEditable: '' },
          disabled,
          onPick: (on) =>
            changeStep(builder, step, 'editable', (held) => {
              held.editable = setListed(held, held.editable, field.key, on)
            }),
        }),
    step.sections.length === 0
      ? null
      : row(
          'Section',
          select({
            value: field.section,
            where: `${place}/section`,
            dataset: { fieldSection: '' },
            disabled,
            choices: step.sections.map((section) => [section.key, wordsOf(section.key)] as const),
            onPick: (value) => change('section', (held) => (held.section = value)),
          })
        ),
    typeof filled === 'string'
      ? el('p', { class: 'hint' }, `A connector fills this in: ${filled}.`)
      : null,
    row(
      'Key',
      input({
        value: field.key,
        where: `${place}/key`,
        class: 'b-code',
        dataset: { fieldKey: '' },
        disabled,
        onCommit: (text) =>
          builder.edit(`${place}/key`, (model) => {
            const key = renameField(model, step.key, field.key, text)
            builder.identity.set(placeOf(step.key, key), builder.identity.get(place) ?? place)
            builder.field = key
          }),
      }),
      'What the API, the rules and the exported files call the answer.'
    )
  )
}

// ---- The step --------------------------------------------------------------

function renderStepTab(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const place = placeOf(step.key)
  const at = (what: string): string => `${place}/${what}`
  const disabled = !builder.build
  const labels = fieldLabels(builder.model)
  return el(
    'div',
    {
      class: `b-panel-body ${ply(index)}`,
      key: `step ${builder.identity.get(place) ?? place}`,
    },
    el('h2', { class: 'b-panel-title' }, stepName(step)),
    row(
      'Name',
      input({
        value: stepName(step),
        where: at('key'),
        dataset: { stepKey: '' },
        disabled,
        onCommit: (text) => {
          if (text.trim() === stepName(step)) return builder.render()
          builder.edit(at('key'), (model) => {
            const key = renameStep(model, step.key, text.toLowerCase())
            // The page keeps the elements of a renamed step, so a click that ends the typing lands.
            for (const field of [undefined, ...step.fields.map((entry) => entry.key)]) {
              const old = placeOf(step.key, field)
              builder.identity.set(placeOf(key, field), builder.identity.get(old) ?? old)
            }
            builder.step = key
          })
        },
      }),
      'One or two words, such as “Chair review”.'
    ),
    renderWho(builder, step, index, disabled),
    renderOutcomes(builder, step, index, disabled),
    renderSkip(builder, step, labels),
    renderTiming(builder, step, disabled),
    renderCalls(builder, step, index),
    renderRules(builder, step, labels),
    renderGrants(builder, step, index),
    group(
      'targets',
      'As text, for developers',
      '',
      false,
      row(
        'Who acts',
        input({
          value: targetsOfStep(step).join(', '),
          where: `${place}/target:0`,
          class: 'b-code',
          dataset: { target: '0' },
          disabled: disabled || step.parts.length > 0,
          onCommit: (text) =>
            changeStep(builder, step, 'targets', (held) => {
              held.targets = splitList(text)
            }),
        }),
        'starter, user:<id>, group:<id>, team:<name>, field:<key> or manager-of:starter'
      ),
      row(
        'Answers',
        input({
          value: step.outcomes,
          where: at('outcomes'),
          class: 'b-code',
          dataset: { outcomes: '' },
          disabled,
          placeholder: index === 0 ? 'submit' : 'approve, reject, send_back',
          onInput: (text) =>
            changeStep(builder, step, 'outcomes', (held) => (held.outcomes = text), true),
        }),
        'The names that the API and the permissions use.'
      )
    ),
    press({
      label: 'Remove this step',
      icon: 'trash',
      kind: 'danger',
      disabled: disabled || builder.model.steps.length <= 1,
      dataset: { removeStep: '' },
      onClick: () => {
        const next = builder.model.steps[index === 0 ? 1 : index - 1]?.key ?? ''
        const name = stepName(step)
        builder.edit(`remove ${step.key}`, (model) => removeStep(model, step.key))
        builder.select(next, undefined, 'step')
        builder.sheet = false
        builder.message = `Removed “${name}”.`
        builder.render()
      },
    })
  )
}

/** The answers a new one is picked from, after the first step. */
const COMMON = ['approve', 'reject', 'send_back'] as const

/** What the person of the step can answer, each with where it leads (WF-2). */
function renderOutcomes(
  builder: Builder,
  step: BuilderStep,
  index: number,
  disabled: boolean
): HTMLElement {
  const place = placeOf(step.key)
  const held = splitList(step.outcomes)
  const change = (what: string, mutate: (entry: BuilderStep) => void): void =>
    changeStep(builder, step, `outcomes ${what}`, mutate)
  const add = (outcome: string): void => {
    change(`add ${outcome}`, (entry) => {
      entry.outcomes = [...splitList(entry.outcomes), outcome].join(', ')
    })
  }
  return el(
    'fieldset',
    { class: 'b-outcomes', key: 'outcomes', dataset: { outcomeList: '' } },
    el('legend', {}, index === 0 ? 'The button that sends it' : 'What they can answer'),
    el(
      'ul',
      {},
      held.map((outcome) =>
        el(
          'li',
          { key: outcome, dataset: { outcomeChip: outcome } },
          el(
            'div',
            { class: 'b-outcome-name' },
            input({
              value: wordsOf(outcome),
              where: `${place}/outcome:${outcome}`,
              label: 'Words on the button',
              dataset: { outcomeName: outcome },
              disabled,
              onCommit: (text) => change(outcome, (entry) => renameOutcome(entry, outcome, text)),
            }),
            held.length > 1
              ? press({
                  label: `Remove ${wordsOf(outcome)}`,
                  icon: 'close',
                  iconOnly: true,
                  kind: 'quiet',
                  disabled,
                  dataset: { removeOutcome: outcome },
                  onClick: () => change('remove', (entry) => removeOutcome(entry, outcome)),
                })
              : null
          ),
          index > 0 && outcome !== 'send_back'
            ? renderWay(builder, step, index, outcome, disabled)
            : el('span', { class: 'hint' }, outcomeWords(builder.model, step, outcome))
        )
      )
    ),
    disabled
      ? null
      : el(
          'div',
          { class: 'b-actions' },
          index === 0
            ? null
            : COMMON.filter((outcome) => !held.includes(outcome)).map((outcome) =>
                press({
                  label: wordsOf(outcome),
                  icon: 'plus',
                  kind: 'quiet',
                  key: `add ${outcome}`,
                  dataset: { addOutcome: outcome },
                  onClick: () => add(outcome),
                })
              ),
          press({
            label: 'Another',
            icon: 'plus',
            kind: 'quiet',
            key: 'add another',
            dataset: { addOutcome: 'other' },
            onClick: () => {
              const key = outcomeFrom('answer', held)
              builder.focus = `${place}/outcome:${key}`
              add(key)
            },
          })
        )
  )
}

/** Where one answer leads: the next step, another one, or the end (WF-2). */
function renderWay(
  builder: Builder,
  step: BuilderStep,
  index: number,
  outcome: string,
  disabled: boolean
): HTMLElement {
  const way = step.transitions[outcome]
  const next = builder.model.steps[index + 1]
  const value = way?.end !== undefined ? 'end' : way?.to !== undefined ? `to:${way.to}` : ''
  const set = (
    what: string,
    make: (held: Transition | undefined) => Transition | undefined
  ): void =>
    changeStep(builder, step, `transitions/${outcome}/${what}`, (held) => {
      const made = make(held.transitions[outcome])
      if (made === undefined) delete held.transitions[outcome]
      else held.transitions[outcome] = made
    })
  return el(
    'div',
    { class: 'b-way', key: `way ${outcome}` },
    select({
      value,
      where: `${placeOf(step.key)}/way:${outcome}`,
      dataset: { way: outcome },
      disabled,
      choices: [
        ['', next === undefined ? 'Then it is finished' : `Then ${stepName(next)}`],
        ['end', way?.end === undefined ? 'Then it ends' : `Then it ends as “${wordsOf(way.end)}”`],
        ...builder.model.steps
          .filter((entry, at) => entry !== step && at !== index + 1)
          .map(
            (entry) =>
              [
                `to:${entry.key}`,
                `Then ${builder.model.steps.indexOf(entry) < index ? 'back to' : 'straight to'} ${stepName(entry)}`,
              ] as const
          ),
      ],
      onPick: (picked) =>
        set('to', (held) => {
          const comment = held?.comment === undefined ? {} : { comment: held.comment }
          if (picked === 'end')
            return { end: outcome === 'reject' ? 'rejected' : outcome, ...comment }
          if (picked.startsWith('to:')) return { to: picked.slice(3), ...comment }
          return held?.comment === undefined ? undefined : { next: true, ...comment }
        }),
    }),
    check({
      checked: way?.comment === 'required',
      label: 'Needs a comment',
      where: `${placeOf(step.key)}/way:${outcome}/comment`,
      dataset: { wayComment: outcome },
      disabled,
      onPick: (on) =>
        set('comment', (held) => {
          const { comment: _, ...rest } = held ?? { next: true as const }
          if (on) return { ...rest, comment: 'required' }
          return rest.end === undefined && rest.to === undefined ? undefined : rest
        }),
    })
  )
}

/** Who the step goes to (AS-1): picked by name, or written as a target. */
function renderWho(
  builder: Builder,
  step: BuilderStep,
  index: number,
  disabled: boolean
): HTMLElement {
  // The parts of a step (WF-6) are built in the new interface; here they are read.
  if (step.parts.length > 0) {
    return el(
      'div',
      { dataset: { parts: String(step.parts.length) } },
      el('p', {}, `${whoActs(builder, step)}. ${completionWords(step)}.`),
      el('p', { class: 'hint' }, 'Change the parts of this step in the new form builder.')
    )
  }
  const targets = step.targets.filter((target) => target !== '')
  const set = (next: readonly string[]): void =>
    changeStep(builder, step, 'targets', (held) => {
      held.targets = next.filter((target) => target.trim() !== '')
    })
  const { users, groups, teams } = builder.directory
  const people = builder.model.steps.flatMap((entry) =>
    entry.fields
      .filter((field) => field.control === 'user')
      .map((field) => ({ target: `field:${field.key}`, name: fieldName(field) }))
  )
  const options = (label: string, list: readonly { target: string; name: string }[]): Child =>
    list.length === 0
      ? null
      : el(
          'optgroup',
          { label },
          list
            .filter((entry) => !targets.includes(entry.target))
            .map((entry) => el('option', { value: entry.target }, entry.name))
        )
  return el(
    'fieldset',
    { class: 'b-who', key: 'who', dataset: { who: '' } },
    el('legend', {}, 'Who acts'),
    el(
      'ul',
      { class: 'b-chips' },
      targets.map((target) =>
        el(
          'li',
          { class: 'b-chip', key: target },
          targetWords(builder, target),
          press({
            label: `Remove ${targetWords(builder, target)}`,
            icon: 'close',
            iconOnly: true,
            kind: 'quiet',
            disabled,
            dataset: { removeTarget: target },
            onClick: () => set(targets.filter((entry) => entry !== target)),
          })
        )
      )
    ),
    el(
      'select',
      {
        value: '',
        disabled,
        aria: { label: 'Add who acts' },
        dataset: { addTarget: '', field: `${placeOf(step.key)}/targets` },
        onChange: (event) => {
          const { value } = event.currentTarget as HTMLSelectElement
          if (value !== '') set([...targets.filter((entry) => entry !== 'starter'), value])
        },
      },
      el('option', { value: '' }, 'Add someone'),
      options('From the submission', [
        { target: 'starter', name: 'The person who starts it' },
        { target: 'manager-of:starter', name: 'The starter’s manager' },
        ...people.map((entry) => ({ ...entry, name: `The person in “${entry.name}”` })),
      ]),
      options('Teams', teams),
      options('Groups', groups),
      options('People', users)
    ),
    builder.completion &&
      index > 0 &&
      (targets.length > 1 ||
        targets.some((target) => /^(group|team):/.test(target)) ||
        step.completion !== '')
      ? renderCompletion(builder, step, disabled)
      : null
  )
}

/** Who must decide before the step completes (AS-7). */
function renderCompletion(builder: Builder, step: BuilderStep, disabled: boolean): HTMLElement {
  const kind = step.completion === '' || step.completion === 'all' ? step.completion : 'count'
  const set = (value: string, typing = false): void =>
    changeStep(builder, step, 'completion', (held) => (held.completion = value), typing)
  return el(
    'div',
    { class: 'b-completion', key: 'completion' },
    row(
      'Who must decide',
      select({
        value: kind,
        where: `${placeOf(step.key)}/completion`,
        dataset: { completion: '' },
        disabled,
        choices: [
          ['', 'The first one who picks it up'],
          ['all', 'Everyone'],
          ['count', 'A number of them'],
        ],
        onPick: (value) => set(value === 'count' ? '2' : value),
      })
    ),
    kind === 'count'
      ? row(
          'How many',
          input({
            value: step.completion,
            where: `${placeOf(step.key)}/completionCount`,
            type: 'number',
            min: '1',
            dataset: { completionCount: '' },
            disabled,
            onInput: (value) => {
              if (/^[1-9][0-9]*$/.test(value.trim())) set(value.trim(), true)
            },
          })
        )
      : null
  )
}

function renderSkip(
  builder: Builder,
  step: BuilderStep,
  labels: ReadonlyMap<string, string>
): HTMLElement {
  const held = step.skipWhen
  const words = held === undefined ? '' : conditionText(held, labels)
  const unsure = unsureReads(builder.model, held)
  return el(
    'fieldset',
    { class: 'b-skip', key: 'skip', dataset: { skipWhen: '' } },
    el('legend', {}, 'Skip'),
    el(
      'p',
      { dataset: { skipText: '' } },
      held === undefined ? 'This step is never skipped.' : `Skip this step when ${words}`
    ),
    held === undefined
      ? null
      : renderCondition(builder, {
          condition: held,
          where: `${placeOf(step.key)}/skipWhen`,
          labels,
          set: (next, typing) =>
            changeStep(builder, step, 'skipWhen', (entry) => (entry.skipWhen = next), typing),
        }),
    unsure.length === 0
      ? null
      : el(
          'div',
          { class: 'b-note', key: 'unsure', dataset: { skipUnsure: '' } },
          el(
            'p',
            {},
            `Without an answer to ${unsure.map((field) => `“${fieldName(field)}”`).join(' and ')} the form cannot be sent on.`
          ),
          press({
            label: 'Require it',
            kind: 'quiet',
            disabled: !builder.build,
            dataset: { requireRead: '' },
            onClick: () =>
              builder.edit(`${placeOf(step.key)}/skipWhen/require`, (model) => {
                for (const field of unsureReads(model, stepOf(model, step.key)?.skipWhen))
                  field.required = true
              }),
          })
        ),
    held === undefined
      ? press({
          label: 'Add skip condition',
          icon: 'plus',
          kind: 'quiet',
          disabled: !builder.build,
          dataset: { addSkip: '' },
          onClick: () =>
            changeStep(builder, step, 'skipWhen', (entry) => {
              entry.skipWhen = defaultCondition(labels)
            }),
        })
      : press({
          label: 'Never skip',
          kind: 'quiet',
          disabled: !builder.build,
          dataset: { removeSkip: '' },
          onClick: () =>
            changeStep(builder, step, 'skipWhen', (entry) => (entry.skipWhen = undefined)),
        })
  )
}

/** A number of minutes as a person says it: "1 day", "90 minutes". */
export function minutesWords(text: string): string {
  const minutes = Number(text)
  if (!Number.isInteger(minutes) || minutes <= 0) return ''
  const [size, noun] =
    minutes % 1440 === 0 ? [1440, 'day'] : minutes % 60 === 0 ? [60, 'hour'] : [1, 'minute']
  const amount = minutes / size
  return `${amount} ${noun}${amount === 1 ? '' : 's'}`
}

function renderTiming(builder: Builder, step: BuilderStep, disabled: boolean): HTMLElement {
  const minutes = (
    label: string,
    what: 'reminderMinutes' | 'deadlineMinutes' | 'idleMinutes',
    placeholder: string
  ): HTMLElement =>
    row(
      label,
      input({
        value: step[what],
        where: `${placeOf(step.key)}/${what}`,
        type: 'number',
        min: '1',
        placeholder,
        dataset: { [what]: '' },
        disabled,
        onInput: (value) => changeStep(builder, step, what, (held) => (held[what] = value), true),
      }),
      minutesWords(step[what])
    )
  const summary = [
    step.reminderMinutes === '' ? '' : `reminder every ${minutesWords(step.reminderMinutes)}`,
    step.deadlineMinutes === '' ? '' : `due in ${minutesWords(step.deadlineMinutes)}`,
    step.takeover === 'always' ? 'anyone may take over' : '',
    step.takeover === 'after-idle' ? 'takeover when idle' : '',
  ].filter((entry) => entry !== '')
  return group(
    'timing',
    'Time and takeover',
    summary.length === 0 ? 'None' : summary.join(', '),
    false,
    minutes('Reminder every, in minutes', 'reminderMinutes', 'No reminder'),
    minutes('Due after, in minutes', 'deadlineMinutes', 'No deadline'),
    row(
      'Also goes to, when it is overdue',
      input({
        value: step.escalationTargets,
        where: `${placeOf(step.key)}/escalationTargets`,
        placeholder: 'team:<name>, user:<id>',
        dataset: { escalationTargets: '' },
        disabled,
        onCommit: (text) =>
          changeStep(builder, step, 'escalationTargets', (held) => (held.escalationTargets = text)),
      }),
      splitList(step.escalationTargets)
        .map((target) => targetWords(builder, target))
        .join(', ')
    ),
    row(
      'Someone else may take it over',
      select({
        value: step.takeover === 'never' && step.raw?.takeover !== 'never' ? '' : step.takeover,
        where: `${placeOf(step.key)}/takeover`,
        dataset: { takeover: '' },
        disabled,
        choices: [
          ['', 'No'],
          ['always', 'At any time'],
          ['after-idle', 'When the holder has been idle'],
          ['never', 'Never'],
        ],
        onPick: (value) =>
          changeStep(builder, step, 'takeover', (held) => {
            held.takeover = isTakeover(value) ? value : ''
          }),
      })
    ),
    step.takeover === 'after-idle' ? minutes('Idle for, in minutes', 'idleMinutes', '60') : null
  )
}

const EFFECT_WORDS: Readonly<Record<RuleEffect, string>> = {
  show: 'Show',
  hide: 'Hide',
  collapse: 'Collapse',
  require: 'Require',
  lock: 'Lock',
  skip: 'Skip',
}

function renderRules(
  builder: Builder,
  step: BuilderStep,
  labels: ReadonlyMap<string, string>
): HTMLElement {
  const count = step.rules.length
  const names: readonly (readonly [string, string])[] = [
    ...step.fields.map((field) => [field.key, fieldName(field)] as const),
    ...step.sections.map(
      (section) => [`section:${section.key}`, `Section ${wordsOf(section.key)}`] as const
    ),
  ]
  const change = (what: string, mutate: (held: BuilderStep) => void, typing = false): void =>
    changeStep(builder, step, `rules/${what}`, mutate, typing)
  const renderRule = (rule: BuilderRule, index: number): HTMLElement => {
    const targets = splitList(rule.targets)
    const set = (mutate: (held: BuilderRule) => void, typing = false): void =>
      change(
        String(index),
        (held) => {
          const entry = held.rules[index]
          if (entry !== undefined) mutate(entry)
        },
        typing
      )
    const where = `${placeOf(step.key)}/rule:${index}`
    return el(
      'div',
      { class: 'b-rule', key: `rule ${index}`, dataset: { ruleIndex: String(index) } },
      el(
        'p',
        { dataset: { ruleText: '' } },
        `${EFFECT_WORDS[rule.effect]} ${targets.map((key) => labels.get(key) ?? key).join(', ') || 'nothing yet'} when ${conditionText(rule.when, labels)}`
      ),
      row(
        'Do this',
        select({
          value: rule.effect,
          where: `${where}/effect`,
          dataset: { ruleEffect: '' },
          disabled: !builder.build,
          choices: Object.entries(EFFECT_WORDS),
          onPick: (value) =>
            set((held) => (held.effect = isRuleEffect(value) ? value : held.effect)),
        })
      ),
      el(
        'fieldset',
        { class: 'b-rule-targets' },
        el('legend', {}, 'To'),
        names.map(([key, name]) =>
          check({
            checked: targets.includes(key),
            label: name,
            where: `${where}/target:${key}`,
            dataset: { ruleTarget: key },
            disabled: !builder.build,
            onPick: (on) =>
              set((held) => {
                const next = splitList(held.targets).filter((entry) => entry !== key)
                held.targets = (on ? [...next, key] : next).join(', ')
              }),
          })
        )
      ),
      renderCondition(builder, {
        condition: rule.when,
        where: `${where}/when`,
        labels,
        set: (next, typing) => set((held) => (held.when = next), typing),
      }),
      press({
        label: 'Remove rule',
        kind: 'quiet',
        disabled: !builder.build,
        dataset: { removeRule: String(index) },
        onClick: () => change('remove', (held) => held.rules.splice(index, 1)),
      })
    )
  }
  return group(
    'rules',
    'Rules on this form',
    count === 0 ? 'None' : String(count),
    false,
    step.rules.map(renderRule),
    names.length === 0
      ? el('p', { class: 'hint' }, 'Add a field first; a rule shows, hides or requires one.')
      : press({
          label: 'Add rule',
          icon: 'plus',
          kind: 'quiet',
          disabled: !builder.build,
          dataset: { addRule: '' },
          onClick: () =>
            change('add', (held) =>
              held.rules.push({ when: defaultCondition(labels), effect: 'show', targets: '' })
            ),
        })
  )
}

/** The outcomes each person of the step may choose (AC-4): checked pairs become grants. */
function renderGrants(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const pairs = grantsOfStep(step, builder.starters, builder.actor)
  const keyOf = (pair: (typeof pairs)[number]): string =>
    [pair.step, pair.principal, pair.outcome].join('\u0000')
  const grant = async (): Promise<void> => {
    let granted = 0
    try {
      for (const pair of pairs) {
        if (builder.grants.get(keyOf(pair)) === false) continue
        await grantOutcome(builder, pair)
        granted += 1
      }
      builder.message = granted === 1 ? 'Granted 1 outcome' : `Granted ${granted} outcomes`
    } catch (error: unknown) {
      builder.message = messageOf(error)
    }
    builder.render()
  }
  return group(
    'grants',
    'Permission to answer',
    pairs.length === 0 ? 'Nobody named yet' : '',
    false,
    pairs.length === 0
      ? el('p', { class: 'hint' }, 'Name a person, a group or a team and a button first.')
      : el(
          'div',
          { class: 'grants' },
          pairs.map((pair) =>
            el(
              'label',
              { class: 'inline', key: keyOf(pair) },
              el('input', {
                type: 'checkbox',
                checked: builder.grants.get(keyOf(pair)) ?? true,
                dataset: {
                  grantCheck: '',
                  grantStep: pair.step,
                  grantTarget: pair.target,
                  grantPrincipal: pair.principal,
                  grantOutcome: pair.outcome,
                },
                onChange: (event) => {
                  const { checked } = event.currentTarget as HTMLInputElement
                  builder.grants.set(keyOf(pair), checked)
                },
              }),
              `${wordsOf(pair.outcome)}: ${targetWords(builder, pair.target === 'starter' && builder.starters.length > 0 ? pair.principal : pair.target)}`
            )
          )
        ),
    pairs.length === 0
      ? null
      : press({
          label: 'Give these permissions',
          dataset: { grant: String(index) },
          onClick: () => void grant(),
        })
  )
}

// ---- The form --------------------------------------------------------------

function renderFlowTab(builder: Builder): HTMLElement {
  const { model } = builder
  const disabled = !builder.build
  return el(
    'div',
    { class: 'b-panel-body', key: 'flow', dataset: { settings: '' } },
    el('h2', { class: 'b-panel-title' }, builder.title),
    conflictBoxes(builder, 'flow'),
    check({
      checked: model.anonymous,
      label: el(
        'span',
        { dataset: { anonymousLabel: '' } },
        model.anonymous
          ? 'Anonymous access: on. Anyone with the link can start without signing in.'
          : 'Anonymous access: off. A person signs in to start.'
      ),
      where: 'settings/anonymous',
      dataset: { anonymous: '' },
      disabled,
      onPick: (on) => builder.edit('settings/anonymous', (held) => (held.anonymous = on)),
    }),
    row(
      'An answer can be undone for, in hours',
      input({
        value: model.undoHours,
        where: 'settings/undoHours',
        type: 'number',
        min: '1',
        placeholder: 'The usual period',
        dataset: { undoHours: '' },
        disabled,
        onInput: (value) =>
          builder.edit('settings/undoHours', (held) => (held.undoHours = value), true),
      })
    ),
    row(
      'No undo after this step',
      select({
        value: model.steps.some((step) => step.key === model.finalStep) ? model.finalStep : '',
        where: 'settings/finalStep',
        dataset: { finalStep: '' },
        disabled,
        choices: [['', 'None'], ...model.steps.map((step) => [step.key, stepName(step)] as const)],
        onPick: (value) => builder.edit('settings/finalStep', (held) => (held.finalStep = value)),
      })
    )
  )
}
