// The form of an HTTP connection: general, address, authentication, operations.
// It names a secret and never takes its value.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useToast } from '@astryxdesign/core/Toast'
import { type FormEvent, type ReactNode, useState } from 'react'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { invalidate } from '../../lib/query.js'
import { navigate } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { humanize } from '../../lib/words.js'
import { PlusIcon, TrashIcon } from '../../ui/icons.js'
import { PageSection } from '../../ui/page.js'
import { changeConnection, type HttpDefinition } from './api.js'
import css from './connections.module.css'
import { SecretLines } from './SecretLines.js'
import {
  definitionFrom,
  type FormValues,
  missingIn,
  nameFrom,
  PRESETS,
  type Preset,
  valuesOf,
  withoutPath,
} from './words.js'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const error = (message: string | undefined) =>
  message === undefined ? {} : { status: { type: 'error' as const, message } }

export function ConnectionForm(props: {
  readonly preset: Preset
  readonly taken: readonly string[]
  readonly held?: { readonly name: string; readonly definition: HttpDefinition }
}): ReactNode {
  const { preset, held } = props
  const shape = PRESETS[preset]
  const { me } = useSession()
  const toast = useToast()
  const [values, setValues] = useState<FormValues>(() =>
    valuesOf(held?.definition ?? shape.definition, held?.name ?? shape.name)
  )
  const [tried, setTried] = useState(false)
  const [running, setRunning] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const [cut, setCut] = useState(false)
  const set = (change: Partial<FormValues>): void => setValues({ ...values, ...change })
  const missing = missingIn(values, held === undefined ? props.taken : [])
  const said = (key: string): string | undefined => (tried ? missing[key] : undefined)
  const secret = nameFrom(values.secret)
  const setOperation = (index: number, change: Partial<FormValues['operations'][number]>): void =>
    set({
      operations: values.operations.map((one, at) => (at === index ? { ...one, ...change } : one)),
    })

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setTried(true)
    if (running || Object.keys(missing).length > 0) return
    setRunning(true)
    setProblem(undefined)
    const name = held?.name ?? nameFrom(values.name)
    const refused = await changeConnection(me.id, name, definitionFrom(values, preset))
    setRunning(false)
    setProblem(refused)
    if (refused !== undefined) return
    invalidate('connections')
    toast({ body: held === undefined ? `${humanize(name)} is added` : 'Changes saved' })
    navigate(to.connections(name))
  }

  return (
    <form className={css.form} onSubmit={(event) => void submit(event)} noValidate>
      <PageSection title="General">
        <div className={css.fields}>
          <TextInput
            label="Name"
            description="What the builder calls it."
            value={values.name}
            onChange={(name) =>
              set({
                name,
                // The secret goes by the name of the connection until somebody names it.
                ...(values.secret !== '' && values.secret === (nameFrom(values.name) || shape.name)
                  ? { secret: nameFrom(name) || shape.name }
                  : {}),
              })
            }
            isRequired
            isDisabled={held !== undefined}
            {...error(said('name'))}
          />
          <TextArea
            label="Purpose"
            isOptional
            rows={2}
            maxLength={200}
            placeholder={
              preset === 'chat'
                ? 'Tells the finance channel what was decided'
                : 'Cost centers and budgets from the finance system'
            }
            value={values.purpose}
            onChange={(purpose) => set({ purpose })}
          />
        </div>
      </PageSection>
      <PageSection title="Address">
        <div className={css.fields}>
          <TextInput
            type="url"
            label={preset === 'chat' ? 'Address of the chat service' : 'Address'}
            {...(preset === 'chat'
              ? { description: 'Only the host is kept. The rest of a webhook address is a secret.' }
              : {})}
            placeholder={shape.address}
            value={values.url}
            onChange={(url) => {
              // The address of a chat webhook is a password: only its host stays on the page.
              const kept = preset === 'chat' ? withoutPath(url.trim()) : url
              setCut(preset === 'chat' && kept !== url.trim())
              set({ url: kept })
            }}
            isRequired
            {...error(said('url'))}
          />
          {cut ? (
            <Banner
              status="info"
              title="The secret part of the address was removed. It belongs in the configuration of the server."
            />
          ) : null}
        </div>
      </PageSection>
      <PageSection title="Authentication">
        <div className={css.fields}>
          <TextInput
            label="Name of the secret"
            isOptional={preset === 'http'}
            isRequired={preset !== 'http'}
            description={
              preset === 'webhook'
                ? 'The key that signs each request. The value stays on the server.'
                : 'The value stays on the server.'
            }
            value={values.secret}
            onChange={(next) => set({ secret: next })}
          />
          {secret === '' ? null : (
            <SecretLines
              preset={preset}
              secret={secret}
              address={values.url.trim() || shape.address}
            />
          )}
        </div>
      </PageSection>
      <PageSection title="Operations" note="What a form can ask of it or send to it.">
        <ul className={css.operations}>
          {values.operations.map((operation, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: an operation has no identity before it has a name
            <li key={index} className={css.operation} data-operation-form={index}>
              <TextInput
                label="Name"
                value={operation.name}
                onChange={(name) => setOperation(index, { name })}
                isRequired
                {...error(said(`operation-${index}`))}
              />
              <Selector
                label="Access"
                value={operation.access}
                options={[
                  { value: 'read', label: 'Reads' },
                  { value: 'write', label: 'Sends' },
                ]}
                onChange={(access: string) =>
                  setOperation(index, {
                    access: access === 'read' ? 'read' : 'write',
                    ...(access === 'write' && operation.method === 'GET' ? { method: 'POST' } : {}),
                    ...(access === 'read' && operation.method === 'POST' ? { method: 'GET' } : {}),
                  })
                }
              />
              <Selector
                label="Method"
                value={operation.method}
                options={METHODS}
                onChange={(method: string) => setOperation(index, { method })}
              />
              <TextInput
                label="Path"
                value={operation.path}
                onChange={(path) => setOperation(index, { path })}
              />
              <TextInput
                label="Parameters"
                placeholder="student, term"
                value={operation.params}
                onChange={(params) => setOperation(index, { params })}
              />
              {values.operations.length === 1 ? null : (
                <span className={css.removes}>
                  <IconButton
                    label={`Remove operation ${operation.name || index + 1}`}
                    variant="ghost"
                    icon={<Icon icon={TrashIcon} size="sm" />}
                    onClick={() =>
                      set({ operations: values.operations.filter((_, at) => at !== index) })
                    }
                  />
                </span>
              )}
            </li>
          ))}
        </ul>
        {preset === 'http' ? (
          <div>
            <Button
              label="Add operation"
              size="sm"
              icon={<Icon icon={PlusIcon} size="sm" />}
              onClick={() =>
                set({
                  operations: [
                    ...values.operations,
                    { name: '', access: 'read', method: 'GET', path: '/', params: '' },
                  ],
                })
              }
            />
          </div>
        ) : null}
      </PageSection>
      {problem === undefined ? null : (
        <div role="alert">
          <Banner
            status="error"
            title="The connection was not saved"
            description={problem.message}
          />
        </div>
      )}
      <div className={css.submit}>
        <Button label="Cancel" href={to.connections(held?.name)} />
        <Button
          type="submit"
          label={held === undefined ? 'Add connection' : 'Save changes'}
          variant="primary"
          isLoading={running}
        />
      </div>
    </form>
  )
}
