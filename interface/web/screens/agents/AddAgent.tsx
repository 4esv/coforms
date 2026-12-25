// Make an agent (AG-1): its name, what it may do in plain words, the forms, and
// the day it ends. The server answers its key once and keeps no copy, so the
// dialog after it shows the key until the person says that they have it.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Icon } from '@astryxdesign/core/Icon'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useRef, useState } from 'react'
import { type CreatedAgent, createAgent } from '../../../client/client.js'
import { type AgentPermission, NEVER, PERMISSIONS } from '../../data/agents.js'
import { attempt } from '../../data/people.js'
import { useForms } from '../../data/requests.js'
import { invalidate } from '../../lib/query.js'
import { currentTime } from '../../lib/sources.js'
import { useToast } from '../../lib/toast.js'
import { count, humanize, shortDate } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { CopyIcon } from '../../ui/icons.js'
import css from './agents.module.css'

const DAY = 86_400_000
const SPANS = [7, 30, 90, 180, 365]

export function AddAgent(props: {
  /** The longest that this server lets an agent work, in days. */
  readonly longest: number
  readonly onClose: () => void
}): ReactNode {
  const forms = useForms()
  const [name, setName] = useState('')
  const [may, setMay] = useState<readonly AgentPermission[]>(['prepare'])
  const [every, setEvery] = useState(false)
  const [chosen, setChosen] = useState<readonly string[]>([])
  const spans = SPANS.filter((days) => days <= props.longest)
  const choices = spans.length === 0 ? [props.longest] : spans
  const [days, setDays] = useState(choices.includes(30) ? 30 : (choices[0] ?? 1))
  const [made, setMade] = useState<CreatedAgent | undefined>(undefined)
  // The dialog closes itself after the act; the key must outlive that.
  const showing = useRef(false)
  const now = currentTime()

  if (made !== undefined) return <KeyOnce made={made} onClose={props.onClose} />
  return (
    <ActionDialog
      open
      width={560}
      title="Add agent"
      description="An agent is a program that works for you with a key of its own. It can never do more than you can, and everything it does names you both."
      onClose={() => {
        if (!showing.current) props.onClose()
      }}
      action={{
        label: 'Add agent',
        disabled: name.trim() === '' || (!every && chosen.length === 0),
        onAction: async () => {
          const answers: CreatedAgent[] = []
          const refused = await attempt(async () => {
            answers.push(
              await createAgent({
                name: name.trim(),
                may: ['read', ...may],
                flows: every ? ['*'] : chosen,
                expiresAt: currentTime() + days * DAY,
              })
            )
          })
          const [answer] = answers
          if (refused !== undefined || answer === undefined) return refused
          showing.current = true
          setMade(answer)
          invalidate('agents')
          return undefined
        },
      }}
    >
      <TextInput
        label="Name"
        htmlName="agent-name"
        isRequired
        hasAutoFocus
        autoComplete="off"
        description="It stands beside your name in every history, for example Desk helper."
        value={name}
        onChange={setName}
      />
      <CheckboxList
        label="It may"
        value={['read', ...may]}
        onChange={(next: string[]) =>
          setMay(
            PERMISSIONS.map(({ key }) => key).filter((key) => key !== 'read' && next.includes(key))
          )
        }
      >
        {PERMISSIONS.map(({ key, label, about }) => (
          <CheckboxListItem
            key={key}
            value={key}
            label={label}
            description={<span className={css.about}>{about}</span>}
            isDisabled={key === 'read'}
          />
        ))}
      </CheckboxList>
      <p className={css.never} data-agent-never="">
        {NEVER}
      </p>
      <RadioList
        label="On"
        value={every ? 'every' : 'some'}
        onChange={(value: string) => setEvery(value === 'every')}
      >
        <RadioListItem value="some" label="The forms that I choose" />
        <RadioListItem
          value="every"
          label="Every form of mine"
          description="Also the ones that you get later"
        />
      </RadioList>
      {every ? null : (
        <MultiSelector
          label="Forms"
          isRequired
          hasSearch
          value={[...chosen]}
          onChange={(next) => setChosen(next)}
          options={(forms.data ?? []).map((form) => ({
            value: form.slug,
            label: form.title ?? humanize(form.slug),
          }))}
          isLoading={forms.data === undefined && forms.problem === undefined}
          data-agent-forms=""
        />
      )}
      <Selector
        label="Ends after"
        value={String(days)}
        onChange={(value: string | null) => value !== null && setDays(Number(value))}
        description={`Its key stops working on ${shortDate(now + days * DAY, now)}. You can end it at any time.`}
        options={choices.map((span) => ({ value: String(span), label: count(span, 'day') }))}
      />
    </ActionDialog>
  )
}

/** The key, once. */
function KeyOnce(props: { readonly made: CreatedAgent; readonly onClose: () => void }): ReactNode {
  const { agent, key } = props.made
  const toast = useToast()
  return (
    <Dialog isOpen onOpenChange={(next) => !next && props.onClose()} width={560} padding={5}>
      <DialogHeader title={`${agent.name} is added`} />
      <div className={css.once}>
        <p>Give this key to the program. Whoever has it can do what you allowed, in your name.</p>
        <div className={css.key}>
          <code data-agent-key="">{key}</code>
          <Button
            label="Copy key"
            icon={<Icon icon={CopyIcon} size="sm" />}
            onClick={() =>
              void navigator.clipboard.writeText(key).then(() => toast({ body: 'Key copied' }))
            }
          />
        </div>
        <Banner
          status="warning"
          title="This key is shown once."
          description="The server keeps no copy. If you lose it, end this agent and add another."
        />
        <span className={css.end}>
          <Button label="Done" variant="primary" onClick={props.onClose} data-agent-done="" />
        </span>
      </div>
    </Dialog>
  )
}
