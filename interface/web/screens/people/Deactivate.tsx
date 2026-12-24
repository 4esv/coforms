// Deactivate a person (ID-5): what follows stands in the dialog before it
// happens, and what happened stands on the page after it.

import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useState } from 'react'
import { deprovisionUser, type Submission } from '../../../client/client.js'
import { type Directory, formsWords, type Principal, type Use } from '../../data/access.js'
import { attempt } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { Problem } from '../../lib/errors.js'
import { useSession } from '../../lib/session.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { TextSkeleton } from '../../ui/page.js'
import { PrincipalField } from './parts.js'
import css from './people.module.css'
import { type Refused, reassignAll } from './Reassign.js'
import { leavingOf } from './work.js'

/** What became of the work: the page says it until somebody leaves. */
export interface Left {
  /** What went back to the others who can take it. */
  readonly released: readonly { readonly id: string; readonly number: string }[]
  /** What nobody can act on now. */
  readonly alone: readonly Submission[]
  readonly given: number
  readonly to: string | undefined
  readonly refused: readonly Refused[]
}

const LINKS = 5
/** "REQ-1042, REQ-1043 and 4 more", each a link. */
export function Numbers(props: {
  readonly rows: readonly { readonly id: string; readonly number: string }[]
}): ReactNode {
  const { rows } = props
  return (
    <>
      {rows.slice(0, LINKS).map((row, index) => (
        <span key={row.id} className={css.whole}>
          <Link href={to.request(row.number)}>{row.number}</Link>
          {index < Math.min(rows.length, LINKS) - 1 ? ', ' : ''}
        </span>
      ))}
      {rows.length > LINKS ? ` and ${rows.length - LINKS} more` : ''}
    </>
  )
}

export function DeactivateDialog(props: {
  readonly person: { readonly id: string; readonly displayName: string }
  readonly rows: readonly Submission[] | undefined
  readonly uses: readonly Use[]
  readonly directory: Directory | undefined
  readonly onClose: () => void
  readonly onDone: (left: Left) => void
}): ReactNode {
  const { person, rows, uses } = props
  const { can } = useSession()
  const [heir, setHeir] = useState<Principal | undefined>(undefined)
  const name = person.displayName
  const leaving = leavingOf(person.id, rows ?? [])
  const mine = [...leaving.back, ...leaving.alone]
  const movable = mine.filter((row) => can('task.reassign', row.flowSlug))
  return (
    <ActionDialog
      open
      width={560}
      title={`Deactivate ${name}?`}
      onClose={props.onClose}
      action={{
        label: 'Deactivate',
        destructive: true,
        disabled: rows === undefined,
        onAction: async () => {
          let refused: readonly Refused[] = []
          if (heir !== undefined && movable.length > 0) {
            const answer = await reassignAll(movable, heir.id, `${name} left`)
            if (answer instanceof Problem) return answer
            refused = answer
          }
          const back: { id: string; number: string }[] = []
          const problem = await attempt(async () => {
            const { released } = await deprovisionUser(person.id)
            for (const task of released) {
              const row = rows?.find((entry) => entry.id === task.instanceId)
              back.push({ id: task.instanceId, number: row?.number ?? 'A request' })
            }
          })
          if (problem !== undefined) return problem
          const moved = new Set(
            heir === undefined
              ? []
              : movable
                  .filter((row) => !refused.some((entry) => entry.number === row.number))
                  .map((row) => row.id)
          )
          const alone = leaving.alone.filter((row) => !moved.has(row.id))
          props.onDone({
            released: back.filter((task) => !alone.some((row) => row.id === task.id)),
            alone,
            given: moved.size,
            to: heir?.name,
            refused,
          })
          return undefined
        },
      }}
    >
      {rows === undefined ? (
        <TextSkeleton lines={4} />
      ) : (
        <ul className={css.list} data-deactivation="">
          <li>Their sign-in ends at once. What they did stays in every history.</li>
          {leaving.back.length === 0 ? null : (
            <li>
              {`${count(leaving.back.length, 'request')} that they claimed ${leaving.back.length === 1 ? 'returns' : 'return'} to the others who can take ${leaving.back.length === 1 ? 'it' : 'them'}: `}
              <Numbers rows={leaving.back} />
            </li>
          )}
          {leaving.alone.length === 0 ? null : (
            <li>
              {`${count(leaving.alone.length, 'request')} will have no assignee: `}
              <Numbers rows={leaving.alone} />
            </li>
          )}
          {leaving.shared.length === 0 ? null : (
            <li>{`${count(leaving.shared.length, 'request')} ${leaving.shared.length === 1 ? 'waits' : 'wait'} for them and for others. The others can still take ${leaving.shared.length === 1 ? 'it' : 'them'}.`}</li>
          )}
          {mine.length + leaving.shared.length === 0 ? <li>They have no open requests.</li> : null}
          {uses.length === 0 ? null : (
            <li>{`${formsWords(uses)} ${new Set(uses.map((use) => use.slug)).size === 1 ? 'names' : 'name'} them as an assignee. Later requests need another one.`}</li>
          )}
        </ul>
      )}
      {movable.length === 0 ? null : (
        <PrincipalField
          label={`Reassign ${count(movable.length, 'request')} to`}
          people
          isOptional
          directory={props.directory}
          value={heir}
          onChange={setHeir}
          without={new Set([`person:${person.id}`])}
        />
      )}
    </ActionDialog>
  )
}
