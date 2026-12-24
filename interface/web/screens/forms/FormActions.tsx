// What can be done with one form: the menu of its row, the dialog that makes a
// copy, and the file. Each entry is there only when the session may use it; the
// server still decides (A9).

import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useCallback, useState } from 'react'
import { createFlow, writeDraft } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { navigate } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { changedForms, type FormRow, readDefinition, titleOf } from './data.js'
import { type Definition, fileOf, slugOf } from './starters.js'

/** Whether the session may make a form of any name. */
export const useMayCreate = (): boolean => useSession().can('flow.build', '*')
export const useMayChange = (): ((slug: string) => boolean) => {
  const { can } = useSession()
  return useCallback((slug) => can('flow.build', slug) || can('flow.edit', slug), [can])
}

/** Make the form and its first draft. A draft that is refused leaves the empty form, and says so. */
export async function createForm(
  slug: string,
  title: string,
  definition: Definition
): Promise<Problem | undefined> {
  try {
    const made = await createFlow({ slug, title })
    await writeDraft({ version: made.version, definition }, slug)
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  } finally {
    changedForms()
  }
}

/** Save the definition of a form as a file on this computer. */
export async function exportForm(slug: string): Promise<void> {
  const text = fileOf(await readDefinition(slug))
  const address = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = address
  link.download = `${slug}.flow.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(address), 10_000)
}

export function FormMenu(props: {
  readonly form: FormRow
  readonly onDuplicate: (form: FormRow) => void
}): ReactNode {
  const { form } = props
  const { can } = useSession()
  const mayChange = useMayChange()(form.slug)
  const mayCreate = useMayCreate()
  const toast = useToast()
  const published = form.publishedVersion !== undefined
  const link = (label: string, href: string) => ({ label, onClick: () => navigate(href) })
  const work = [
    ...(published && can('instance.start', form.slug)
      ? [link('Start a request', to.newRequest(form.slug))]
      : []),
    ...(mayChange
      ? [
          link('Edit', to.editForm(form.slug)),
          link('Preview and test', to.editForm(form.slug, 'test')),
        ]
      : []),
  ]
  const look = [
    ...(published ? [link('Report', to.reports(form.slug))] : []),
    ...(mayChange
      ? [
          link('Permissions', to.editForm(form.slug, 'permissions')),
          link('Versions', to.versions(form.slug)),
        ]
      : []),
  ]
  const file = [
    ...(mayChange && mayCreate
      ? [{ label: 'Duplicate', onClick: () => props.onDuplicate(form) }]
      : []),
    ...(mayChange
      ? [
          {
            label: 'Export file',
            onClick: () =>
              void exportForm(form.slug).then(
                () => toast({ body: `Exported ${form.slug}.flow.json` }),
                (error: unknown) =>
                  toast({
                    type: 'error',
                    body: `The form was not exported. ${problemOf(error).message}`,
                  })
              ),
          },
        ]
      : []),
  ]
  const parts = [work, look, file].filter((part) => part.length > 0)
  if (parts.length === 0) return null
  return (
    <MoreMenu
      label={`Actions for ${titleOf(form)}`}
      size="sm"
      alignment="end"
      items={parts.flatMap((part, index) =>
        index === 0 ? part : [{ type: 'divider' as const }, ...part]
      )}
      {...{ 'data-form-menu': form.slug }}
    />
  )
}

/** A copy with a name and an address of its own. */
export function DuplicateDialog(props: {
  readonly form: FormRow | undefined
  readonly taken: readonly string[]
  readonly onClose: () => void
}): ReactNode {
  if (props.form === undefined) return null
  return <Duplicate key={props.form.slug} {...props} form={props.form} />
}

function Duplicate(props: {
  readonly form: FormRow
  readonly taken: readonly string[]
  readonly onClose: () => void
}): ReactNode {
  const { form, taken } = props
  const [title, setTitle] = useState(`${titleOf(form)} (copy)`)
  const [address, setAddress] = useState<string | undefined>(undefined)
  const slug = address ?? slugOf(title, taken)
  const used = taken.includes(slug)
  return (
    <ActionDialog
      open
      title={`Duplicate ${titleOf(form)}`}
      description="The copy has the same fields, steps and rules. It is a draft, and nobody has access to it but you and the administrators."
      action={{
        label: 'Create copy',
        disabled: title.trim() === '' || slug === '' || used,
        onAction: async () => {
          let definition: Definition
          try {
            definition = await readDefinition(form.slug)
          } catch (error: unknown) {
            return problemOf(error)
          }
          const refused = await createForm(slug, title.trim(), definition)
          if (refused === undefined) navigate(to.editForm(slug))
          return refused
        },
      }}
      onClose={props.onClose}
    >
      <TextInput label="Title" value={title} onChange={setTitle} isRequired hasAutoFocus />
      <TextInput
        label="Address"
        description="Part of every link to the form. It cannot change later."
        value={slug}
        onChange={(value) => setAddress(slugOf(value) + (/[-\s]$/.test(value) ? '-' : ''))}
        isRequired
        {...(used
          ? {
              status: { type: 'error' as const, message: 'An existing form uses this address.' },
            }
          : {})}
      />
    </ActionDialog>
  )
}
