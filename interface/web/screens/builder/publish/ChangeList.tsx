// DF-6, S03: the changes between two versions as a list of sentences, grouped
// by what they are about, with who made each. `sides` adds both values.

import { Icon } from '@astryxdesign/core/Icon'
import type { ReactNode } from 'react'
import { count, through } from '../../../lib/words.js'
import { None, When } from '../../../ui/status.js'
import { GROUPS, type Sentence } from './changes.js'
import css from './publish.module.css'

export function ChangeList(props: {
  readonly sentences: readonly Sentence[]
  readonly nameOf: (id: string) => string
  /** Both values beside each other, and when. */
  readonly sides?: boolean
  /** The headings of the two sides. */
  readonly from?: string
  readonly to?: string
}): ReactNode {
  const { sentences, nameOf } = props
  const breaking = sentences.filter((entry) => entry.breaks !== undefined)
  const rest = sentences.filter((entry) => entry.breaks === undefined)
  const parts = [
    ...(breaking.length > 0
      ? [{ title: 'Check these first', items: breaking, tone: 'warning' }]
      : []),
    ...GROUPS.map((group) => ({
      title: group as string,
      items: rest.filter((entry) => entry.group === group),
      tone: undefined,
    })).filter((part) => part.items.length > 0),
  ]
  return (
    <div className={css.changes} data-changes={sentences.length}>
      {parts.map((part) => (
        <section key={part.title} aria-label={part.title}>
          <h3>
            {part.tone === undefined ? null : <Icon icon="warning" size="sm" color="warning" />}
            {part.title}
            <span className={css.quiet}>{part.items.length}</span>
          </h3>
          <ul>
            {part.items.map((entry) => (
              <li key={entry.key} data-change={entry.breaks === undefined ? '' : 'breaking'}>
                <p>
                  {entry.words}
                  {entry.breaks === undefined ? null : (
                    <span className={css.follows}>{entry.breaks}</span>
                  )}
                </p>
                <span className={css.by}>
                  {entry.actor === undefined ? '' : through(nameOf(entry.actor), entry.agent)}
                  {props.sides === true && entry.at !== undefined ? (
                    <>
                      {', '}
                      <When at={entry.at} />
                    </>
                  ) : null}
                </span>
                {props.sides === true &&
                (entry.before !== undefined || entry.after !== undefined) ? (
                  <dl className={css.sides}>
                    <div>
                      <dt>{props.from}</dt>
                      <dd>{entry.before ?? <None label="Not set" />}</dd>
                    </div>
                    <div>
                      <dt>{props.to}</dt>
                      <dd>{entry.after ?? <None label="Not set" />}</dd>
                    </div>
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {sentences.length === 0 ? <p className={css.quiet}>{count(0, 'change')}</p> : null}
    </div>
  )
}
