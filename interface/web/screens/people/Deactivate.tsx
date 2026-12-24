// Deactivate a person (ID-5): what follows stands in the dialog before it
// happens, and what happened stands on the page after it.

import { Banner } from '@astryxdesign/core/Banner'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useState } from 'react'
import {
  type DeactivationTask,
  deprovisionUser,
  previewDeactivation,
} from '../../../client/client.js'
import {
  type Directory,
  formsWords,
  type Principal,
  teamWords,
  type Use,
} from '../../data/access.js'
import { attempt } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { Problem, sentence } from '../../lib/errors.js'
import { useQuery } from '../../lib/query.js'
import { useSession } from '../../lib/session.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { PrincipalField } from './parts.js'
import css from './people.module.css'
import { type Refused, reassignAll } from './Reassign.js'

/** What became of the work: the page says it until somebody leaves. */
export interface Left {
  /** What went back to the others who can take it. */
  readonly released: readonly { readonly id: string; readonly number: string }[]
  /** What nobody can act on now. */
  readonly alone: readonly { readonly id: string; readonly number: string }[]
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

/** One request of the preview, as the acts and the lists of this dialog need it. */
const taskOf = ({ request }: DeactivationTask) => request

export function DeactivateDialog(props: {
  readonly person: { readonly id: string; readonly displayName: string }
  readonly uses: readonly Use[]
  readonly directory: Directory | undefined
  readonly onClose: () => void
  readonly onDone: (left: Left) => void
}): ReactNode {
  const { person, uses } = props
  const { can } = useSession()
  const [heir, setHeir] = useState<Principal | undefined>(undefined)
  const name = person.displayName
  // The server says what would happen; nothing of it has happened yet.
  const preview = useQuery(
    ['people', person.id, 'deactivation'],
    () => previewDeactivation(person.id),
    { staleMs: 0 }
  )
  const data = preview.data
  const tasks = data?.tasks ?? []
  const back = tasks.filter((task) => task.others > 0).map(taskOf)
  const alone = tasks.filter((task) => task.others === 0).map(taskOf)
  const movable = tasks.map(taskOf).filter((request) => can('task.reassign', request.flowSlug))
  const owned = data?.forms.filter((form) => form.onlyOwner) ?? []
  const one = back.length === 1
  return (
    <ActionDialog
      open
      width={560}
      title={`Deactivate ${name}?`}
      onClose={props.onClose}
      action={{
        label: 'Deactivate',
        destructive: true,
        disabled: data === undefined || data.refused !== undefined,
        onAction: async () => {
          let refused: readonly Refused[] = []
          if (heir !== undefined && movable.length > 0) {
            const answer = await reassignAll(movable, heir.id, `${name} left`)
            if (answer instanceof Problem) return answer
            refused = answer
          }
          const released: { id: string; number: string }[] = []
          const problem = await attempt(async () => {
            const done = await deprovisionUser(person.id)
            for (const task of done.released) {
              const known = tasks.map(taskOf).find((request) => request.id === task.instanceId)
              released.push({ id: task.instanceId, number: known?.number ?? 'A request' })
            }
          })
          if (problem !== undefined) return problem
          const moved = new Set(
            heir === undefined
              ? []
              : movable
                  .filter((request) => !refused.some((entry) => entry.number === request.number))
                  .map((request) => request.id)
          )
          const nobody = alone.filter((request) => !moved.has(request.id))
          props.onDone({
            released: released.filter((task) => !nobody.some((request) => request.id === task.id)),
            alone: nobody,
            given: moved.size,
            to: heir?.name,
            refused,
          })
          return undefined
        },
      }}
    >
      {preview.problem !== undefined && data === undefined ? (
        <ErrorState
          compact
          problem={preview.problem}
          what="What follows"
          onRetry={() => void preview.reload()}
        />
      ) : data === undefined ? (
        <TextSkeleton lines={4} />
      ) : (
        <>
          {data.refused === undefined ? null : (
            <Banner status="error" title={sentence(data.refused)} />
          )}
          <ul className={css.list} data-deactivation="">
            <li>Their sign-in ends at once. What they did stays in every history.</li>
            {alone.length === 0 ? null : (
              <li>
                {`${count(alone.length, 'request')} will have no assignee: `}
                <Numbers rows={alone} />
              </li>
            )}
            {back.length === 0 ? null : (
              <li>
                {`${count(back.length, 'request')} that they claimed ${one ? 'returns' : 'return'} to the others who can take ${one ? 'it' : 'them'}: `}
                <Numbers rows={back} />
              </li>
            )}
            {tasks.length === 0 ? <li>No request depends on them.</li> : null}
            {owned.length === 0 ? null : (
              <li>{`${owned.map((form) => form.title).join(', ')} will have no owner.`}</li>
            )}
            {uses.length === 0 ? null : (
              <li>{`${formsWords(uses)} ${new Set(uses.map((use) => use.slug)).size === 1 ? 'names' : 'name'} them as an assignee. Later requests need another one.`}</li>
            )}
            {data.teams.length === 0 ? null : (
              <li>{`They leave ${data.teams.map(teamWords).join(', ')}.`}</li>
            )}
            {data.reports === 0 ? null : (
              <li>{`${count(data.reports, 'person', 'people')} ${data.reports === 1 ? 'has' : 'have'} them as the manager. Requests for a manager need another one.`}</li>
            )}
            {data.drafts === 0 ? null : (
              <li>{`${count(data.drafts, 'draft')} of theirs ${data.drafts === 1 ? 'is' : 'are'} never submitted.`}</li>
            )}
          </ul>
        </>
      )}
      {movable.length === tasks.length ? null : (
        <p className={css.quiet} data-not-movable={tasks.length - movable.length}>
          {`To reassign ${movable.length === 0 ? 'them' : `the other ${tasks.length - movable.length}`} here, you need the role Form owner for these forms. `}
          <Link href={to.access()}>Go to Roles and access</Link>
        </p>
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
