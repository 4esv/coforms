// Give open requests of one person to another, all in one act. The server
// answers each request on its own (POST /bulk); what it refused is named.

import { Banner } from '@astryxdesign/core/Banner'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import { applyBulk, type Submission } from '../../../client/client.js'
import type { Directory, Principal } from '../../data/access.js'
import { Problem, problemOf, sentence } from '../../lib/errors.js'
import { changedRequest } from '../../lib/intents.js'
import { operationId } from '../../lib/sources.js'
import { count } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PrincipalField, useDone } from './parts.js'
import css from './people.module.css'
import { parts } from './work.js'

export interface Refused {
  readonly number: string
  readonly reason: string
}

/** Reassign requests; answers what the server refused, or why nothing happened. */
export async function reassignAll(
  rows: readonly Pick<Submission, 'id' | 'number'>[],
  person: string,
  reason: string
): Promise<readonly Refused[] | Problem> {
  const refused: Refused[] = []
  try {
    for (const part of parts(rows)) {
      const answer = await applyBulk({
        id: operationId(),
        requests: part.map((row) => row.id),
        intent: { type: 'reassign', to: person, reason },
      })
      answer.results.forEach((result, index) => {
        if (result.ok) return
        refused.push({
          number: part[index]?.number ?? result.request,
          reason: sentence(result.error ?? 'It did not change'),
        })
      })
    }
    return refused
  } catch (error: unknown) {
    return problemOf(error)
  } finally {
    changedRequest()
  }
}

export function RefusedList({ refused }: { readonly refused: readonly Refused[] }): ReactNode {
  return (
    <Banner
      status="error"
      title={`${count(refused.length, 'request')} did not change`}
      collapsible={{ defaultIsOpen: true }}
    >
      <ul className={css.list}>
        {refused.map((entry) => (
          <li key={entry.number}>{`${entry.number}: ${entry.reason}`}</li>
        ))}
      </ul>
    </Banner>
  )
}

export function ReassignDialog(props: {
  readonly rows: readonly Submission[]
  readonly from: string
  readonly name: string
  readonly directory: Directory | undefined
  readonly onClose: () => void
  readonly onDone: (refused: readonly Refused[]) => void
}): ReactNode {
  const { rows } = props
  const done = useDone()
  const [person, setPerson] = useState<Principal | undefined>(undefined)
  const [reason, setReason] = useState('')
  return (
    <ActionDialog
      open
      title={`Reassign ${count(rows.length, 'request')}`}
      description={`${rows.length === 1 ? 'It leaves' : 'They leave'} the inbox of ${props.name}. The reason is in the history of each request.`}
      onClose={props.onClose}
      action={{
        label: 'Reassign',
        disabled: person === undefined || reason.trim() === '',
        onAction: async () => {
          if (person === undefined) return undefined
          const answer = await reassignAll(rows, person.id, reason.trim())
          if (answer instanceof Problem) return answer
          const stood = rows.length - answer.length
          if (stood > 0) done(undefined, `${count(stood, 'request')} reassigned to ${person.name}`)
          props.onDone(answer)
          return undefined
        },
      }}
    >
      <PrincipalField
        label="Assign to"
        people
        isRequired
        directory={props.directory}
        value={person}
        onChange={setPerson}
        without={new Set([`person:${props.from}`])}
      />
      <TextArea label="Reason" isRequired rows={3} value={reason} onChange={setReason} />
    </ActionDialog>
  )
}
