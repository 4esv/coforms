// The absences of one person as a list, and the question before one ends
// (AS-8, S21). The preferences and the page of a person show the same.

import { Button } from '@astryxdesign/core/Button'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import type { Absence } from '../../../client/client.js'
import { endAway, useFormChoices } from '../../data/away.js'
import { formWords, periodWords } from '../../lib/away.js'
import { useToast } from '../../lib/toast.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { useNow } from '../../ui/status.js'
import { AwayDialog } from './AwayDialog.js'
import css from './away.module.css'

interface Whose {
  /** Who is away, when it is not the reader. */
  readonly person?: { readonly id: string; readonly displayName: string }
}

/** The absences that run or will, each with its two acts; the others stay as a record. */
export function Absences(
  props: Whose & {
    readonly absences: readonly Absence[]
    readonly timeZone: string
    readonly longestDays: number
  }
): ReactNode {
  const { absences, person, timeZone, longestDays } = props
  const [changing, setChanging] = useState<Absence | undefined>(undefined)
  const [ending, setEnding] = useState<Absence | undefined>(undefined)
  const whose = person === undefined ? {} : { person }
  return (
    <>
      <ul className={css.list}>
        {absences.map((absence) => (
          <Row
            key={absence.id}
            absence={absence}
            name={absence.standIn.displayName}
            acts={
              absence.state === 'over' ? null : (
                <>
                  <Button label="Change" size="sm" onClick={() => setChanging(absence)} />
                  <Button
                    label={absence.state === 'running' ? 'End now' : 'Remove'}
                    size="sm"
                    data-end-absence={absence.id}
                    onClick={() => setEnding(absence)}
                  />
                </>
              )
            }
          />
        ))}
      </ul>
      {changing === undefined ? null : (
        <AwayDialog
          {...whose}
          absence={changing}
          timeZone={timeZone}
          longestDays={longestDays}
          onClose={() => setChanging(undefined)}
        />
      )}
      {ending === undefined ? null : (
        <EndAbsence {...whose} absence={ending} onClose={() => setEnding(undefined)} />
      )}
    </>
  )
}

/** The absences in which the reader stands in for others. */
export function StandingIn({ absences }: { readonly absences: readonly Absence[] }): ReactNode {
  return (
    <ul className={css.list}>
      {absences.map((absence) => (
        <Row key={absence.id} absence={absence} name={absence.person.displayName} />
      ))}
    </ul>
  )
}

const STATE: Readonly<Record<string, string>> = { running: 'Now', planned: 'Planned', over: 'Over' }

function Row(props: {
  readonly absence: Absence
  readonly name: string
  readonly acts?: ReactNode
}): ReactNode {
  const { absence } = props
  const now = useNow()
  const forms = useFormChoices()
  const titleOf = (slug: string) => forms.find((form) => form.value === slug)?.label
  const over = absence.endedAt === undefined || absence.state !== 'over' ? '' : ', ended early'
  return (
    <li data-absence={absence.id} data-state={absence.state}>
      <div className={css.facts}>
        <strong>{props.name}</strong>
        <span>{periodWords(absence, now)}</span>
        <span className={css.quiet}>
          {`${STATE[absence.state] ?? ''}${over}. ${formWords(absence.flows, titleOf)}.`}
        </span>
        {absence.note === undefined ? null : <q className={css.note}>{absence.note}</q>}
        {absence.standInGone === true && absence.state !== 'over' ? (
          <span className={css.gone} role="alert">
            {`${absence.standIn.displayName} has no account any more, so nobody stands in. Name another person.`}
          </span>
        ) : null}
      </div>
      {props.acts === undefined || props.acts === null ? null : (
        <div className={css.acts}>{props.acts}</div>
      )}
    </li>
  )
}

/** Ask before an absence ends: the stand-in loses the right at once. */
export function EndAbsence(
  props: Whose & { readonly absence: Absence; readonly onClose: () => void }
): ReactNode {
  const { absence, person } = props
  const toast = useToast()
  const [reason, setReason] = useState('')
  const running = absence.state === 'running'
  const name = absence.standIn.displayName
  const whom = person === undefined ? 'you' : person.displayName
  return (
    <ActionDialog
      open
      title={running ? 'End the absence now' : 'Remove the absence'}
      description={
        running
          ? `${name} can no longer decide for ${whom}. What ${name} decided stays as it is.`
          : `${name} will not stand in for ${whom}.`
      }
      onClose={props.onClose}
      action={{
        label: running ? 'End now' : 'Remove',
        disabled: person !== undefined && reason.trim() === '',
        onAction: async () => {
          const problem = await endAway(
            person === undefined,
            absence.id,
            person === undefined ? undefined : reason.trim()
          )
          if (problem === undefined) {
            toast({ body: running ? 'The absence is over' : 'The absence is removed' })
          }
          return problem
        },
      }}
    >
      {person === undefined ? null : (
        <TextArea
          label="Reason"
          isRequired
          rows={2}
          maxLength={500}
          description="The audit log keeps it."
          value={reason}
          onChange={setReason}
        />
      )}
    </ActionDialog>
  )
}
