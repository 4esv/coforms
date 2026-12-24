// Give a role: which one, to whom and where. A role is a name for rights that
// the server records as a grant with the reason (AC-2, AC-3, I14).

import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import type { Role } from '../../../client/client.js'
import {
  CUSTOM_ROLE,
  type Directory,
  type Principal,
  resourceOf,
  storedOf,
} from '../../data/access.js'
import { GRANT, useChange, useFormSteps } from '../../data/people.js'
import { humanize } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { PrincipalField, useDone } from '../people/parts.js'

const EVERY = '*'

export function AssignRole(props: {
  readonly roles: readonly Role[]
  readonly directory: Directory | undefined
  /** The dialog opens for this role, this person or this form. */
  readonly role?: string
  readonly principal?: Principal
  readonly form?: string
  readonly onClose: () => void
}): ReactNode {
  const forms = useFormSteps()
  const change = useChange()
  const done = useDone()
  const [key, setKey] = useState(props.role)
  const [who, setWho] = useState(props.principal)
  const [form, setForm] = useState<string | undefined>(props.form)
  const [step, setStep] = useState<string | undefined>(undefined)
  const [reason, setReason] = useState('')
  const roles = props.roles.filter((entry) => entry.key !== CUSTOM_ROLE)
  const role = roles.find((entry) => entry.key === key)
  const known = forms.data?.find((entry) => entry.slug === form)
  const atStep = role?.level === 'step'
  const onForm = role !== undefined && role.level !== 'organization'
  const ready =
    role !== undefined &&
    who !== undefined &&
    (!onForm || form !== undefined) &&
    (!atStep || form === EVERY || step !== undefined)
  const steps = (known?.outcomes ?? []).filter((entry) => entry.outcomes.length > 0)
  return (
    <ActionDialog
      open
      title={
        props.principal === undefined ? 'Assign role' : `Assign a role to ${props.principal.name}`
      }
      onClose={props.onClose}
      action={{
        label: 'Assign role',
        disabled: !ready,
        onAction: async () => {
          if (role === undefined || who === undefined) return undefined
          const resource = !onForm
            ? 'org'
            : resourceOf(
                form === EVERY ? undefined : form,
                atStep && step !== EVERY ? step : undefined
              )
          const payload = {
            principal: storedOf(who),
            scopes: [...role.scopes],
            resource,
            ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
          }
          const problem = await change(GRANT, payload)
          if (problem === undefined) {
            done(undefined, `${who.name} is ${role.name}`, () =>
              change(GRANT, { ...payload, change: 'revoked' })
            )
          }
          return problem
        },
      }}
    >
      {props.principal === undefined ? (
        <PrincipalField
          label="Person, group or team"
          isRequired
          directory={props.directory}
          value={who}
          onChange={setWho}
        />
      ) : null}
      {props.role === undefined ? (
        <Selector
          label="Role"
          isRequired
          placeholder="Choose a role"
          value={key}
          onChange={setKey}
          options={roles.map((entry) => ({
            value: entry.key,
            label: entry.name,
            description: entry.description,
          }))}
          {...(role === undefined ? {} : { description: role.description })}
          data-role-field=""
        />
      ) : null}
      {onForm && props.form === undefined ? (
        <Selector
          label="Where"
          isRequired
          placeholder="Choose a form"
          hasSearch
          value={form}
          onChange={(next: string) => {
            setForm(next)
            setStep(undefined)
          }}
          options={[
            { value: EVERY, label: 'Every form' },
            ...(forms.data ?? []).map((entry) => ({ value: entry.slug, label: entry.title })),
          ]}
          data-form-field=""
        />
      ) : null}
      {atStep && form !== undefined && form !== EVERY ? (
        <Selector
          label="Step"
          isRequired
          placeholder="Choose a step"
          value={step}
          onChange={setStep}
          options={[
            { value: EVERY, label: 'Every step' },
            ...steps.map((entry) => ({ value: entry.key, label: humanize(entry.key) })),
          ]}
          description="They decide only when the step is assigned to them."
          data-step-field=""
        />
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
