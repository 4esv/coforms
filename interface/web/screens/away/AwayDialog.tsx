// Name a stand-in for a period, or change one (AS-8, S21). A person does it for
// themselves, and an administrator for somebody else, with a reason.

import { DateInput } from '@astryxdesign/core/DateInput'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ComponentProps, type ReactNode, useMemo, useState } from 'react'
import { type Absence, searchStandIns } from '../../../client/client.js'
import { changeAway, setAway, useFormChoices } from '../../data/away.js'
import { dayAfter, dayIn, dayWords, EVERY_FORM, mayWords } from '../../lib/away.js'
import { useSession } from '../../lib/session.js'
import { currentTime, operationId } from '../../lib/sources.js'
import { useToast } from '../../lib/toast.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PersonField } from '../../ui/fields.js'
import { usePhone } from '../../ui/table.js'
import css from './away.module.css'

type Day = NonNullable<ComponentProps<typeof DateInput>['value']>

export function AwayDialog(props: {
  /** The one to change; a new one without it. */
  readonly absence?: Absence | undefined
  /** Who is away, when it is not the reader. */
  readonly person?: { readonly id: string; readonly displayName: string }
  readonly timeZone: string
  readonly longestDays: number
  readonly onClose: () => void
}): ReactNode {
  const { absence, person, timeZone, longestDays } = props
  const { me } = useSession()
  const phone = usePhone()
  const toast = useToast()
  const known = useFormChoices()
  const [id] = useState(operationId)
  const today = dayIn(currentTime(), timeZone)
  const [from, setFrom] = useState(absence?.from ?? today)
  const [until, setUntil] = useState<string | undefined>(absence?.until)
  const [standIn, setStandIn] = useState(absence?.standIn.id)
  const [name, setName] = useState(absence?.standIn.displayName)
  const [every, setEvery] = useState(absence?.flows.includes(EVERY_FORM) ?? true)
  const [some, setSome] = useState<readonly string[]>(
    absence === undefined || every ? [] : absence.flows
  )
  const [note, setNote] = useState(absence?.note ?? '')
  const [reason, setReason] = useState('')
  const running = absence?.state === 'running'
  const last = dayAfter(from, longestDays - 1)
  // One that names a form which the reader cannot open keeps it.
  const forms = useMemo(() => {
    const listed = new Set(known.map((form) => form.value))
    return [
      ...known,
      ...some.filter((slug) => !listed.has(slug)).map((slug) => ({ value: slug, label: slug })),
    ]
  }, [known, some])
  const [can, cannot] = mayWords({
    standIn: standIn === undefined ? undefined : name,
    person: person?.displayName,
    everyForm: every,
  })
  const whole =
    standIn !== undefined &&
    until !== undefined &&
    (every || some.length > 0) &&
    (person === undefined || reason.trim() !== '')

  const save = async () => {
    if (standIn === undefined || until === undefined) return undefined
    const said = {
      standIn,
      until,
      flows: every ? [EVERY_FORM] : some,
      ...(note.trim() === '' && absence?.note === undefined ? {} : { note: note.trim() }),
      ...(person === undefined ? {} : { reason: reason.trim() }),
    }
    const problem =
      absence === undefined
        ? await setAway({ ...said, from, ...(person && { person: person.id }) }, id)
        : await changeAway(person === undefined, absence.id, {
            ...said,
            ...(from === absence.from ? {} : { from }),
          })
    if (problem === undefined) {
      const now = currentTime()
      const whom = person === undefined ? 'you' : person.displayName
      const when =
        from === until
          ? `on ${dayWords(from, now)}`
          : from <= today
            ? `until ${dayWords(until, now)}`
            : `from ${dayWords(from, now)} to ${dayWords(until, now)}`
      toast({ body: `${name ?? 'Your stand-in'} stands in for ${whom} ${when}` })
    }
    return problem
  }

  return (
    <ActionDialog
      open
      width={520}
      title={
        absence !== undefined
          ? 'Change the absence'
          : person === undefined
            ? 'Name a stand-in'
            : `Name a stand-in for ${person.displayName}`
      }
      onClose={props.onClose}
      action={{
        label: absence === undefined ? 'Name stand-in' : 'Save',
        disabled: !whole,
        onAction: save,
      }}
    >
      <div className={css.fields} data-away-form="">
        <div className={css.days} data-phone={phone ? '' : undefined}>
          <DateInput
            label="First day away"
            isRequired
            value={from as Day}
            min={today as Day}
            isDisabled={running}
            disabledMessage="The absence has begun"
            onChange={(day) => {
              if (day === undefined) return
              setFrom(day)
              if (until !== undefined && until < day) setUntil(undefined)
            }}
          />
          <DateInput
            label="Last day away"
            isRequired
            {...(until === undefined ? {} : { value: until as Day })}
            min={(from > today ? from : today) as Day}
            max={last as Day}
            onChange={setUntil}
          />
        </div>
        <PersonField
          label="Who stands in"
          isRequired
          value={standIn}
          name={name}
          onChange={setStandIn}
          onName={setName}
          find={searchStandIns}
          without={[person?.id ?? me.id]}
        />
        <RadioList
          label="Which forms"
          value={every ? 'every' : 'some'}
          onChange={(next) => setEvery(next === 'every')}
        >
          <RadioListItem value="every" label="Every form" />
          <RadioListItem value="some" label="Only some forms" />
        </RadioList>
        {every ? null : (
          <MultiSelector
            label="Forms"
            isRequired
            placeholder="Choose"
            triggerDisplay="labels"
            hasSearch={forms.length >= 10}
            options={[...forms]}
            value={[...some]}
            onChange={setSome}
          />
        )}
        <TextArea
          label={
            person === undefined ? 'Note for your stand-in' : 'Note for the person who stands in'
          }
          isOptional
          rows={2}
          maxLength={500}
          value={note}
          onChange={setNote}
        />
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
        <div className={css.may} data-may="">
          <p>{can}</p>
          <p>{cannot}</p>
        </div>
      </div>
    </ActionDialog>
  )
}
