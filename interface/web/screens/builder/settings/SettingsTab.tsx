// The settings of the whole form. Each one saves by itself, like a field.

import { Button } from '@astryxdesign/core/Button'
import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { fieldName, stepName } from '../../../../app/builder/edits.js'
import type { BuilderField } from '../../../../app/builder/model.js'
import { to } from '../../../lib/addresses.js'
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

export default function SettingsTab(): ReactNode {
  const builder = useBuilder()
  const { model, may, edit, slug } = builder
  const address = window.location.origin + to.newRequest(slug)
  const settingsMay = may.build
  return (
    <div className={css.scroll} data-settings="">
      <div className={css.column}>
        <ConflictBox place="flow" />
        <Group title="General">
          <Row label="Title" note="The name that people see in the catalog and in emails.">
            <span className={css.value}>{builder.title}</span>
          </Row>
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
          <Row
            label="Undo period"
            note="How long after a withdrawal or a cancellation it can be taken back. Without a number, 24 hours."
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
          title="Definition"
          note="The form as one document, for the command line, a repository or another server."
        >
          <CodeBlock
            code={JSON.stringify(builder.definition, null, 2)}
            language="json"
            title={`${slug}.json`}
            width="100%"
            maxHeight={420}
            size="sm"
            hasLanguageLabel={false}
            isCollapsible
          />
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
            : { status: { type: 'error' as const, message: `${problem} Not saved yet.` } })}
          onChange={change}
          onSelect={() => {
            caret.current = input.current?.selectionStart ?? undefined
          }}
        />
        <div className={css.example}>
          <span className={css.note}>Example</span>
          <span data-subject-example="">
            {exampleSubject(
              problem === undefined ? withKeys(text, fields) : template,
              title,
              fields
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
