// Add a person to the directory (ID-6). The sign-in provider makes the
// temporary password, the server keeps no copy, and this shows it once.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Icon } from '@astryxdesign/core/Icon'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useRef, useState } from 'react'
import { type CreatedUser, createUser } from '../../../client/client.js'
import type { Directory, Principal } from '../../data/access.js'
import { attempt } from '../../data/people.js'
import { to } from '../../lib/addresses.js'
import { navigate } from '../../lib/router.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { CopyIcon } from '../../ui/icons.js'
import { PrincipalField } from './parts.js'
import css from './people.module.css'

export function AddPerson(props: {
  readonly directory: Directory | undefined
  readonly onClose: () => void
}): ReactNode {
  const toast = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [manager, setManager] = useState<Principal | undefined>(undefined)
  const [created, setCreated] = useState<CreatedUser | undefined>(undefined)
  // The dialog closes itself after the act; the password must outlive that.
  const showing = useRef(false)
  const open = (user: CreatedUser): void => {
    props.onClose()
    navigate(to.people(user.id))
  }

  if (created !== undefined) {
    return (
      <Dialog isOpen onOpenChange={(next) => !next && open(created)} width={480} padding={5}>
        <DialogHeader title={`${created.displayName} is added`} />
        <div className={css.fields}>
          <p className={css.words}>
            {`They sign in with ${created.email} and this temporary password, and then choose their own.`}
          </p>
          <div className={css.password}>
            <code data-created-password="">{created.temporaryPassword}</code>
            <Button
              label="Copy password"
              icon={<Icon icon={CopyIcon} size="sm" />}
              onClick={() =>
                void navigator.clipboard
                  .writeText(created.temporaryPassword)
                  .then(() => toast({ body: 'Password copied' }))
              }
            />
          </div>
          <Banner status="warning" title="This password is shown once." />
          <span className={css.end}>
            <Button label="Done" variant="primary" onClick={() => open(created)} />
          </span>
        </div>
      </Dialog>
    )
  }
  return (
    <ActionDialog
      open
      title="Add person"
      onClose={() => {
        if (!showing.current) props.onClose()
      }}
      action={{
        label: 'Add person',
        disabled: name.trim() === '' || email.trim() === '',
        onAction: async () => {
          const made: CreatedUser[] = []
          const refused = await attempt(async () => {
            made.push(
              await createUser({
                email: email.trim(),
                displayName: name.trim(),
                sendInvite: false,
                ...(manager === undefined ? {} : { managerId: manager.id }),
              })
            )
          })
          const user = made[0]
          if (refused !== undefined || user === undefined) return refused
          if (user.temporaryPassword !== '') {
            showing.current = true
            setCreated(user)
            return undefined
          }
          toast({ body: `${user.displayName} is added` })
          navigate(to.people(user.id))
          return undefined
        },
      }}
    >
      <TextInput
        label="Name"
        htmlName="displayName"
        isRequired
        hasAutoFocus
        autoComplete="off"
        value={name}
        onChange={setName}
      />
      <TextInput
        label="Email"
        type="email"
        htmlName="email"
        isRequired
        autoComplete="off"
        description="They sign in with this address."
        value={email}
        onChange={setEmail}
      />
      <PrincipalField
        label="Manager"
        people
        isOptional
        directory={props.directory}
        value={manager}
        onChange={setManager}
        description="A form can send an approval to the manager of a person."
      />
    </ActionDialog>
  )
}
