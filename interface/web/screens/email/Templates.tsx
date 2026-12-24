// The templates to read: when each goes out, to whom, what it says and which
// values it holds. They are part of the product and nobody edits them here.

import { List, ListItem } from '@astryxdesign/core/List'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useState } from 'react'
import { listMailTemplates, type MailTemplate } from '../../../client/client.js'
import { useQuery } from '../../lib/query.js'
import { useSearch } from '../../lib/router.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { usePhone } from '../../ui/table.js'
import css from './email.module.css'
import { MessageFrame } from './MessageFrame.js'
import { templateWords, variableWords } from './words.js'

export function Templates(): ReactNode {
  const [search, change] = useSearch()
  const phone = usePhone()
  const templates = useQuery(['email', 'templates'], listMailTemplates, { staleMs: 600_000 })
  if (templates.data === undefined) {
    return templates.problem === undefined ? (
      <div className={css.waiting}>
        <TextSkeleton lines={9} />
      </div>
    ) : (
      <ErrorState
        problem={templates.problem}
        what="The templates"
        onRetry={() => void templates.reload()}
      />
    )
  }
  const shown =
    templates.data.find((one) => one.effect === search.get('template')) ?? templates.data[0]
  if (shown === undefined) return null
  return (
    <div className={css.templates}>
      {phone ? (
        <div className={css.pick}>
          <Selector
            label="Template"
            value={shown.effect}
            onChange={(template: string) => change({ template })}
            options={templates.data.map((one) => ({
              value: one.effect,
              label: templateWords(one.effect, one.label).name,
            }))}
          />
        </div>
      ) : (
        <nav className={css.names} aria-label="Templates">
          <List density="compact" aria-label="Templates">
            {templates.data.map((one) => {
              const words = templateWords(one.effect, one.label)
              return (
                <ListItem
                  key={one.effect}
                  label={words.name}
                  isSelected={one.effect === shown.effect}
                  onClick={() => change({ template: one.effect })}
                  {...{ 'data-template': one.effect }}
                />
              )
            })}
          </List>
        </nav>
      )}
      <Template key={shown.effect} template={shown} phone={phone} />
    </div>
  )
}

function Template(props: { readonly template: MailTemplate; readonly phone: boolean }): ReactNode {
  const { template } = props
  const [form, setForm] = useState('html')
  const [size, setSize] = useState(props.phone ? 'phone' : 'desktop')
  const words = templateWords(template.effect, template.label)
  return (
    <article className={css.template} data-preview={template.effect}>
      <div className={css.message}>
        <h2>{words.name}</h2>
        <dl className={css.facts}>
          <div>
            <dt>Sent when</dt>
            <dd>{words.when}</dd>
          </div>
          <div>
            <dt>Sent to</dt>
            <dd>{words.to}</dd>
          </div>
          <div>
            <dt>Subject</dt>
            <dd className={css.subject}>{template.preview.subject}</dd>
          </div>
        </dl>
        <div className={css.modes}>
          <SegmentedControl label="Format" value={form} onChange={setForm} size="sm">
            <SegmentedControlItem value="html" label="Formatted" />
            <SegmentedControlItem value="text" label="Plain text" />
          </SegmentedControl>
          {props.phone || form === 'text' ? null : (
            <SegmentedControl label="Width" value={size} onChange={setSize} size="sm">
              <SegmentedControlItem value="desktop" label="Desktop" />
              <SegmentedControlItem value="phone" label="Phone" />
            </SegmentedControl>
          )}
        </div>
        {form === 'html' ? (
          <MessageFrame html={template.preview.html} phone={size === 'phone'} />
        ) : (
          <div className={css.paper}>
            <pre className={css.text}>{template.preview.text}</pre>
          </div>
        )}
      </div>
      <section className={css.variables} aria-label="Variables">
        <h3>Variables</h3>
        <p>Each message fills these in for its own request.</p>
        <dl>
          {template.variables.map((name) => {
            const [label, says] = variableWords(name)
            return (
              <div key={name}>
                <dt>{label}</dt>
                <dd>{says}</dd>
              </div>
            )
          })}
        </dl>
      </section>
    </article>
  )
}
