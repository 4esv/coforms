// What saves, changes and deletes a view of the list. It stands after the
// tabs, and only while there is something to save or a saved view is open.

import { Button } from '@astryxdesign/core/Button'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useState } from 'react'
import { createView, deleteView, type SavedView, updateView } from '../../../client/client.js'
import type { RequestFilter } from '../../data/requests.js'
import { differs, keptOf } from '../../data/views.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { invalidate } from '../../lib/query.js'
import { ActionDialog, Confirm } from '../../ui/dialogs.js'

export { addressOf, NO_FILTER, useSavedViews } from '../../data/views.js'

const attempt = async (act: () => Promise<unknown>): Promise<Problem | undefined> => {
  try {
    await act()
    invalidate('views')
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}

export function SavedViewActions(props: {
  readonly filter: RequestFilter
  readonly saved: SavedView | undefined
  readonly onOpen: (id: string) => void
  readonly onLeave: () => void
}): ReactNode {
  const { filter, saved } = props
  const toast = useToast()
  const [naming, setNaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState('')
  const narrowed =
    filter.q !== '' || filter.form !== '' || filter.status !== '' || filter.step !== ''
  const modified = saved !== undefined && differs(filter, saved)
  const ask = (): void => {
    setName('')
    setNaming(true)
  }
  const say = (problem: Problem | undefined, done: string): void =>
    void toast({ body: problem?.message ?? done })
  return (
    <>
      {saved === undefined && narrowed ? (
        <Button label="Save view" size="sm" variant="ghost" onClick={ask} data-save-view="" />
      ) : null}
      {modified && saved.mine ? (
        <Button
          label="Save changes"
          size="sm"
          variant="ghost"
          clickAction={async () => {
            const { name: kept, columns, team } = saved
            const draft = {
              name: kept,
              columns,
              ...keptOf(filter),
              ...(team === undefined ? {} : { team }),
            }
            say(await attempt(() => updateView(draft, saved.id)), 'View saved')
          }}
        />
      ) : null}
      {saved === undefined ? null : (
        <MoreMenu
          label="View options"
          size="sm"
          items={[
            { label: 'Save as a new view', onClick: ask },
            ...(saved.mine ? [{ label: 'Delete view', onClick: () => setDeleting(true) }] : []),
          ]}
        />
      )}
      <ActionDialog
        open={naming}
        title="Save view"
        description="Only you see it."
        onClose={() => setNaming(false)}
        action={{
          label: 'Save view',
          disabled: name.trim() === '',
          onAction: () =>
            attempt(async () => {
              const made = await createView({ name: name.trim(), ...keptOf(filter) })
              props.onOpen(made.id)
            }),
        }}
      >
        <TextInput label="Name" isRequired value={name} onChange={setName} hasAutoFocus />
      </ActionDialog>
      <Confirm
        open={deleting}
        title={`Delete the view “${saved?.name ?? ''}”?`}
        description="The requests are not affected."
        actionLabel="Delete view"
        onClose={() => setDeleting(false)}
        onAction={() =>
          void attempt(() => deleteView(saved?.id ?? '')).then((problem) => {
            if (problem === undefined) props.onLeave()
            say(problem, 'View deleted')
          })
        }
      />
    </>
  )
}
