// What changed after the request was returned, version by version and answer by
// answer (WF-3): who asked for it, who answered, and what stood there before.

import { Badge } from '@astryxdesign/core/Badge'
import type { ReactNode } from 'react'
import type { Control, JsonValue } from '../../../app/form.js'
import type { InstanceView } from '../../../client/client.js'
import type { PublishedForm } from '../../data/request.js'
import { usePeople, useSession } from '../../lib/session.js'
import { count, exactTime } from '../../lib/words.js'
import { answerWords } from '../../ui/answers.js'
import { type Change, type Revision, rowsChanged } from './history.js'
import { stepName } from './names.js'
import css from './request.module.css'

const listed = (value: JsonValue | undefined): boolean =>
  Array.isArray(value) && value.some((entry) => typeof entry === 'object')

/** One change of an answer: before and after, or the rows of a table that differ. */
export function ChangeRow(props: {
  readonly change: Change
  readonly label: string
  readonly control: Control
  readonly currency?: string | undefined
  readonly nameOf: (id: string) => string
}): ReactNode {
  const { change, label, control } = props
  const say = (value: JsonValue | undefined): string =>
    control === 'user'
      ? value === undefined || value === null
        ? ''
        : props.nameOf(String(value))
      : control === 'signature'
        ? value === undefined || value === null
          ? ''
          : 'Signed'
        : answerWords(value, control, props.currency)
  const table = listed(change.before) || listed(change.after)
  const pairs = table
    ? rowsChanged(change.before, change.after).map((entry) => ({
        key: String(entry.row),
        name: `Row ${entry.row}`,
        before: say(entry.before),
        after: say(entry.after),
      }))
    : [{ key: 'value', name: '', before: say(change.before), after: say(change.after) }]
  return (
    <div className={css.change} data-change={change.key}>
      <dt>{label}</dt>
      {pairs.map((pair) => (
        <dd key={pair.key}>
          {pair.name === '' ? null : <span className={css.quiet}>{pair.name}</span>}
          <del>{pair.before === '' ? 'Not answered' : pair.before}</del>
          <ins>{pair.after === '' ? (table ? 'Removed' : 'Not answered') : pair.after}</ins>
        </dd>
      ))}
    </div>
  )
}

export function Changes(props: {
  readonly revisions: readonly Revision[]
  readonly view: InstanceView
  readonly form: PublishedForm | undefined
  readonly labelOf: (field: string) => string
}): ReactNode {
  const { revisions, view, form } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const who = (id: string | undefined): string =>
    id === undefined ? 'Unknown person' : id === me.id ? 'You' : nameOf(id, view.names)
  // What the read does not name is not there: the page never says that it exists (I8).
  const readable = new Set(view.fields.map((field) => field.key))
  return (
    <div className={css.versions}>
      {[...revisions].reverse().map((revision, index) => {
        const changes = revision.changes.filter((change) => readable.has(change.key))
        const name = stepName(view, revision.step)
        return (
          <section key={revision.at} data-version={revision.version}>
            <h3>
              {`${name}, version ${revision.version}`}
              {index === 0 ? <Badge variant="neutral" label="Current" /> : null}
            </h3>
            <p className={css.quiet}>{`${who(revision.by)}, ${exactTime(revision.at)}`}</p>
            <div className={css.returnedBy}>
              <p>
                {`${who(revision.returned.by)} returned version ${revision.version - 1}${revision.returned.from === undefined ? '' : ` at ${stepName(view, revision.returned.from)}`}, ${exactTime(revision.returned.at)}`}
              </p>
              {revision.returned.comment === undefined ? null : (
                <blockquote>{revision.returned.comment}</blockquote>
              )}
            </div>
            {changes.length === 0 ? (
              <p className={css.quiet}>No answers changed.</p>
            ) : (
              <>
                <p className={css.changedCount}>{`${count(changes.length, 'answer')} changed`}</p>
                <dl className={css.changes}>
                  {changes.map((change) => (
                    <ChangeRow
                      key={change.key}
                      change={change}
                      label={props.labelOf(change.key)}
                      control={
                        form?.fields.find((field) => field.key === change.key)?.control ?? 'text'
                      }
                      currency={form?.fields.find((field) => field.key === change.key)?.currency}
                      nameOf={(id) => nameOf(id, view.names)}
                    />
                  ))}
                </dl>
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
