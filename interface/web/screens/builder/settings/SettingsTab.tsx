// The settings of the whole form. Each one saves by itself, like a field.

import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { fieldName, stepName } from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  emailFieldsOf,
  fieldsForEmail,
  MAX_EMAIL_FIELDS,
} from '../../../../app/builder/model.js'
import type { JsonValue } from '../../../../app/form.js'
import { listInstances, renameFlow } from '../../../../client/client.js'
import { to } from '../../../lib/addresses.js'
import { problemOf } from '../../../lib/errors.js'
import { invalidate, useQuery } from '../../../lib/query.js'
import { Code } from '../../../ui/code.js'
import { answerWords } from '../../../ui/form/index.js'
import { LiveText } from '../fields/LiveText.js'
import { ConflictBox } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import css from './settings.module.css'
import { exampleSubject, insertField, subjectProblem, withKeys, withLabels } from './subject.js'

/** Controls whose answer reads well in one line. */
const IN_SUBJECT: ReadonlySet<string> = new Set([
  'text',
  'number',
  'money',
  'date',
  'select',
  'radio',
  'email',
  'user',
])

/** The title is no part of a version, so it changes at once and for every version (DF-1, I14). */
function Title(): ReactNode {
  const builder = useBuilder()
  const { title, slug, may } = builder
  const [text, setText] = useState(title)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  useEffect(() => setText(title), [title])
  if (!may.text) return <span className={css.value}>{title}</span>
  const save = async (): Promise<void> => {
    const next = text.trim()
    if (next === title) return
    if (next === '') return setText(title)
    try {
      await renameFlow({ title: next }, slug)
      setProblem(undefined)
      await builder.reload()
      invalidate('forms')
      builder.say('Title changed')
    } catch (error: unknown) {
      setProblem(problemOf(error).message)
    }
  }
  return (
    <TextInput
      label="Title"
      isLabelHidden
      width="100%"
      value={text}
      onChange={(next) => setText(next.slice(0, 200))}
      onBlur={() => void save()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') void save()
        if (event.key === 'Escape') setText(title)
      }}
      data-input="form-title"
      {...(problem === undefined ? {} : { status: { type: 'error' as const, message: problem } })}
    />
  )
}

export default function SettingsTab(): ReactNode {
  const builder = useBuilder()
  const { model, may, edit, slug } = builder
  const address = window.location.origin + to.newRequest(slug)
  const settingsMay = may.build
  const [open, setOpen] = useState(false)
  return (
    <div className={css.scroll} data-settings="">
      <div className={css.column}>
        <ConflictBox place="flow" />
        <Group title="General">
          <Row label="Title" note="The name that people see in lists and in emails.">
            <Title />
          </Row>
          <Words
            part="description"
            label="Description"
            note="What the form is for. It stands in the list of forms and above the first field."
            maxLength={500}
            rows={2}
          />
          <Words
            part="category"
            label="Category"
            note="The group of the form in the list of forms, for example Finance."
            maxLength={60}
          />
          <Row
            label="Address"
            note={
              builder.publishedVersion === undefined
                ? 'It opens the form after you publish it.'
                : 'It opens the form for the people who can start a request.'
            }
          >
            <div className={css.address}>
              <code className="truncate" title={address}>
                {address}
              </code>
              <Button
                label="Copy"
                size="sm"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(address)
                    .then(() => builder.say('Address copied'))
                }
              />
            </div>
          </Row>
        </Group>
        <Group title="Requests">
          <Subject />
          <InEmails isDisabled={!settingsMay} />
          <Row
            label="Undo period"
            note="How long a withdrawal or a cancellation can be undone. Empty means 24 hours."
          >
            <NumberInput
              label="Undo period in hours"
              isLabelHidden
              width={140}
              min={1}
              max={8760}
              isWheelEnabled={false}
              units="hours"
              hasClear
              placeholder="24"
              isDisabled={!settingsMay}
              data-input="undo-hours"
              value={model.undoHours === '' ? null : Number(model.undoHours)}
              onChange={(value: number | null) =>
                edit('settings/undoHours', (held) => {
                  held.undoHours = value === null ? '' : String(Math.max(1, Math.round(value)))
                })
              }
            />
          </Row>
          <Row
            label="Final step"
            note="After this step is completed, nothing on the request can be undone."
          >
            <Selector
              label="Final step"
              isLabelHidden
              width={280}
              isDisabled={!settingsMay}
              data-input="final-step"
              value={model.finalStep === '' ? 'none' : model.finalStep}
              options={[
                { value: 'none', label: 'None' },
                { type: 'divider' },
                ...model.steps.map((step, index) => ({
                  value: step.key,
                  label: `${index + 1}. ${stepName(step)}`,
                })),
              ]}
              onChange={(value) =>
                edit('settings/finalStep', (held) => {
                  held.finalStep = value === null || value === 'none' ? '' : value
                })
              }
            />
          </Row>
        </Group>
        <Group
          title="Advanced"
          note="The definition of the form as one document, for the command line, a repository or another server."
        >
          <Collapsible trigger="Definition" isOpen={open} onOpenChange={setOpen}>
            {open ? (
              <Code code={JSON.stringify(builder.definition, null, 2)} title={`${slug}.json`} />
            ) : null}
          </Collapsible>
        </Group>
      </div>
    </div>
  )
}

function Group(props: {
  readonly title: string
  readonly note?: string
  readonly children: ReactNode
}): ReactNode {
  const id = useId()
  return (
    <section className={css.group} aria-labelledby={id}>
      <h2 id={id}>{props.title}</h2>
      {props.note === undefined ? null : <p className={css.note}>{props.note}</p>}
      {props.children}
    </section>
  )
}

/** A text about the form that the definition holds as it is. */
function Words(props: {
  readonly part: 'description' | 'category'
  readonly label: string
  readonly note: string
  readonly maxLength: number
  readonly rows?: number
}): ReactNode {
  const { model, may, edit } = useBuilder()
  const held = model.raw?.[props.part]
  return (
    <Row label={props.label} note={props.note}>
      <LiveText
        label={props.label}
        isLabelHidden
        name={props.part}
        maxLength={props.maxLength}
        value={typeof held === 'string' ? held : ''}
        isDisabled={!may.text}
        {...(props.rows === undefined ? {} : { rows: props.rows })}
        onChange={(text) =>
          edit(`settings/${props.part}`, (next) => {
            const raw = { ...next.raw }
            if (text.trim() === '') delete raw[props.part]
            else raw[props.part] = text.trim()
            next.raw = raw
          })
        }
      />
    </Row>
  )
}

function Row(props: {
  readonly label: string
  readonly note: string
  readonly children: ReactNode
}): ReactNode {
  return (
    <div className={css.row}>
      <div>
        <h3>{props.label}</h3>
        <p className={css.note}>{props.note}</p>
      </div>
      <div className={css.control}>{props.children}</div>
    </div>
  )
}

/** The answers that leave in an email (SE-2, ADR 0034). The mailbox keeps them, so the form names each one. */
function InEmails(props: { readonly isDisabled: boolean }): ReactNode {
  const { model, edit } = useBuilder()
  const chosen = emailFieldsOf(model) ?? []
  const full = chosen.length >= MAX_EMAIL_FIELDS
  return (
    <Row
      label="Include in emails"
      note={`An email about a request also shows these answers, up to ${MAX_EMAIL_FIELDS}, to a reader who may see them in the request.`}
    >
      <MultiSelector
        label="Include in emails"
        isLabelHidden
        placeholder="No answers"
        triggerDisplay="labels"
        hasClear
        isDisabled={props.isDisabled}
        data-input="email-fields"
        options={fieldsForEmail(model).map((field) => ({
          value: field.key,
          label: fieldName(field),
          ...(full && !chosen.includes(field.key) ? { disabled: true } : {}),
        }))}
        value={[...chosen]}
        onChange={(keys: readonly string[]) =>
          edit('settings/emailFields', (held) => {
            const raw = { ...held.raw }
            if (keys.length === 0) delete raw.emailFields
            else raw.emailFields = keys.slice(0, MAX_EMAIL_FIELDS)
            held.raw = raw
          })
        }
      />
    </Row>
  )
}

function wordsOfAnswer(value: unknown, field: BuilderField): string {
  // The list gives a person with the name (VT-1).
  if (typeof value === 'object' && value !== null && 'displayName' in value)
    return String(value.displayName)
  return answerWords(value as JsonValue | undefined, field.control)
}

/** The subject: words and fields, and how a request would read in a list. */
function Subject(): ReactNode {
  const builder = useBuilder()
  const { model, may, edit, title, definition } = builder
  const fields = [
    ...new Map(
      model.steps.flatMap((step) => step.fields).map((field) => [field.key, field] as const)
    ).values(),
  ]
  const usable = fields.filter((field) => IN_SUBJECT.has(field.control))
  const template = typeof definition.title === 'string' ? definition.title : ''
  const [text, setText] = useState(() => withLabels(template, fields))
  const input = useRef<HTMLInputElement>(null)
  const caret = useRef<number | undefined>(undefined)
  const problem = subjectProblem(text, fields)
  // The newest request shows best how a subject reads; without one, made-up answers.
  const keys = usable.map((field) => field.key).join(',')
  const newest = useQuery(
    builder.publishedVersion === undefined || keys === ''
      ? null
      : ['requests', 'example', builder.slug, keys],
    () =>
      listInstances(
        builder.slug,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'submitted',
        1,
        undefined,
        'desc',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        keys
      ),
    { staleMs: 600_000 }
  )
  const request = newest.data?.items[0]
  const answers = Object.fromEntries(
    usable.flatMap((field) => {
      const words = wordsOfAnswer(request?.fields?.[field.key], field)
      return words === '' ? [] : [[field.key, words]]
    })
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a template that is not what stands here replaces it
  useEffect(() => {
    if (withKeys(text, fields).trim() !== template) setText(withLabels(template, fields))
  }, [template])
  const change = (next: string): void => {
    setText(next)
    if (subjectProblem(next, fields) !== undefined) return
    const kept = withKeys(next, fields).trim()
    edit('settings/title', (held) => {
      const raw = { ...held.raw }
      if (kept === '') delete raw.title
      else raw.title = kept
      held.raw = raw
    })
  }
  const pick = (field: BuilderField): void => {
    const put = insertField(text, caret.current ?? text.length, fieldName(field))
    change(put.text)
    caret.current = put.caret
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(put.caret, put.caret)
    })
  }
  return (
    <Row label="Subject" note="What a request is called in lists, search and emails.">
      <div className={css.subject}>
        <TextInput
          ref={input}
          label="Subject"
          isLabelHidden
          width="100%"
          value={text}
          placeholder={`${title}: the first text answer`}
          isDisabled={!may.text}
          autoComplete="off"
          data-input="subject"
          {...(problem === undefined
            ? {}
            : { status: { type: 'error' as const, message: `${problem} Not saved.` } })}
          onChange={change}
          onSelect={() => {
            caret.current = input.current?.selectionStart ?? undefined
          }}
        />
        <div className={css.example}>
          <span className={css.note}>
            {request === undefined ? 'Example' : 'The newest request'}
          </span>
          <span data-subject-example="">
            {exampleSubject(
              problem === undefined ? withKeys(text, fields) : template,
              title,
              fields,
              answers
            )}
          </span>
        </div>
        {may.text && usable.length > 0 ? (
          <span>
            <DropdownMenu
              button={{ label: 'Insert field', size: 'sm' }}
              menuMaxHeight={320}
              items={usable.map((field) => ({
                label: fieldName(field),
                onClick: () => pick(field),
              }))}
            />
          </span>
        ) : null}
      </div>
    </Row>
  )
}
