// Give a person, a group or a team access to this form with a preset.

import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import { type Directory, type Principal, storedOf } from '../../../data/access.js'
import { GRANT, useChange } from '../../../data/people.js'
import { humanize, outcomeVerb } from '../../../lib/words.js'
import { ActionDialog } from '../../../ui/dialogs.js'
import { PrincipalField, useDone } from '../../people/parts.js'
import { decisionGrant, PRESETS, type StepWork, scopesFor } from './grants.js'

export function AddAccess(props: {
  readonly slug: string
  readonly steps: readonly StepWork[]
  readonly directory: Directory | undefined
  readonly onClose: () => void
}): ReactNode {
  const { slug, steps } = props
  const post = useChange()
  const done = useDone()
  const [who, setWho] = useState<Principal | undefined>(undefined)
  const [key, setKey] = useState('requester')
  const [at, setAt] = useState<readonly string[]>([])
  const [reason, setReason] = useState('')
  const preset = PRESETS.find((entry) => entry.key === key)
  return (
    <ActionDialog
      open
      title="Add access"
      onClose={props.onClose}
      action={{
        label: 'Add access',
        disabled: who === undefined || (preset?.steps === true && at.length === 0),
        onAction: async () => {
          if (who === undefined || preset === undefined) return undefined
          const principal = storedOf(who)
          const why = reason.trim() === '' ? {} : { reason: reason.trim() }
          const grants =
            preset.steps === true
              ? [
                  { principal, resource: `flow:${slug}`, scopes: ['flow.read'] },
                  ...steps
                    .filter((step) => at.includes(step.key))
                    .map((step) => decisionGrant(slug, principal, step.key, step.outcomes)),
                ]
              : [{ principal, resource: `flow:${slug}`, scopes: scopesFor(preset.abilities) }]
          const payloads = grants.map((grant) => ({ ...grant, scopes: [...grant.scopes], ...why }))
          const problem = await post(GRANT, ...payloads)
          if (problem === undefined) {
            done(undefined, `${who.name} is ${preset.label}`, () =>
              post(GRANT, ...payloads.map((payload) => ({ ...payload, change: 'revoked' })))
            )
          }
          return problem
        },
      }}
    >
      <PrincipalField
        label="Person, group or team"
        isRequired
        directory={props.directory}
        value={who}
        onChange={setWho}
      />
      <RadioList label="Access" value={key} onChange={setKey}>
        {PRESETS.filter((entry) => entry.steps !== true || steps.length > 0).map((entry) => (
          <RadioListItem
            key={entry.key}
            value={entry.key}
            label={entry.label}
            description={entry.about}
          />
        ))}
      </RadioList>
      {preset?.steps === true ? (
        <CheckboxList label="Steps" isRequired value={[...at]} onChange={setAt}>
          {steps.map((step) => (
            <CheckboxListItem
              key={step.key}
              value={step.key}
              label={humanize(step.key)}
              description={step.outcomes.map(outcomeVerb).join(', ')}
            />
          ))}
        </CheckboxList>
      ) : null}
      <TextArea
        label="Reason"
        isOptional
        rows={2}
        value={reason}
        onChange={setReason}
        description="The audit log keeps it."
      />
    </ActionDialog>
  )
}
