// The views that people save: a name for the filters, the order, the columns
// and the row height of the list, for the person alone or for a team of theirs.
// The server keeps them (ADR 0028). What saves stands at the end of the filter
// row, and only while something differs; the rest is in the menu of the page.

import { Button } from '@astryxdesign/core/Button'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useState } from 'react'
import {
  createView,
  deleteView,
  listTeams,
  type SavedView,
  updateView,
  type ViewDraft,
} from '../../../client/client.js'
import { isNarrowed, type RequestFilter } from '../../data/requests.js'
import { differs, keptOf } from '../../data/views.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { invalidate, useQuery } from '../../lib/query.js'
import { useSession } from '../../lib/session.js'
import { humanize } from '../../lib/words.js'
import { ActionDialog, Confirm } from '../../ui/dialogs.js'
import type { TableSettings } from '../../ui/table.js'

export { addressOf, NO_FILTER, useSavedViews } from '../../data/views.js'

const ONLY_ME = ' '

const attempt = async (act: () => Promise<unknown>): Promise<Problem | undefined> => {
  try {
    await act()
    invalidate('views')
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}

/** The teams that a view can be shared with: the ones that the reader belongs to. */
function useMyTeams(when: boolean): readonly string[] {
  const { me } = useSession()
  const teams = useQuery(when ? ['teams'] : null, listTeams, { staleMs: 300_000 })
  return (teams.data ?? [])
    .filter((team) => team.members.includes(me.id))
    .map((team) => team.name)
    .sort()
}

export interface ViewActs {
  /** At the end of the filter row: "Save view", or "Save changes" and "Reset". */
  readonly bar: ReactNode
  /** For the menu of the page. */
  readonly items: readonly {
    readonly label: string
    readonly onClick: () => void
    readonly variant?: 'destructive'
  }[]
  readonly dialogs: ReactNode
}

export function useViewActs(props: {
  readonly filter: RequestFilter
  readonly saved: SavedView | undefined
  readonly settings: TableSettings
  readonly onOpen: (id: string) => void
  /** Back to what the view keeps. */
  readonly onReset: (saved: SavedView) => void
  readonly onLeave: () => void
}): ViewActs {
  const { filter, saved, settings } = props
  const toast = useToast()
  const [asking, setAsking] = useState<'new' | 'edit' | 'delete' | undefined>(undefined)
  const [name, setName] = useState('')
  const [team, setTeam] = useState(ONLY_ME)
  const teams = useMyTeams(asking === 'new' || asking === 'edit')
  const modified =
    saved === undefined
      ? isNarrowed(filter) || settings.changed
      : differs(filter, saved) || settings.changed

  const open = (kind: 'new' | 'edit'): void => {
    setName(kind === 'edit' ? (saved?.name ?? '') : '')
    setTeam(kind === 'edit' ? (saved?.team ?? ONLY_ME) : ONLY_ME)
    setAsking(kind)
  }
  const draft = (named: string, shared: string): ViewDraft => ({
    name: named,
    ...keptOf(filter),
    columns: [...settings.shown],
    density: settings.density,
    ...(shared === ONLY_ME ? {} : { team: shared }),
  })
  const save = async (): Promise<void> => {
    if (saved === undefined) return
    const problem = await attempt(() =>
      updateView(draft(saved.name, saved.team ?? ONLY_ME), saved.id)
    )
    if (problem === undefined) settings.reset()
    toast({ body: problem?.message ?? `View “${saved.name}” saved` })
  }

  const bar = !modified ? null : saved === undefined ? (
    <Button
      label="Save view"
      size="sm"
      variant="secondary"
      onClick={() => open('new')}
      data-save-view=""
    />
  ) : (
    <>
      <Button
        label="Reset"
        size="sm"
        variant="ghost"
        onClick={() => {
          settings.reset()
          props.onReset(saved)
        }}
      />
      {saved.mine ? (
        <Button
          label="Save changes"
          size="sm"
          variant="secondary"
          clickAction={save}
          data-save-changes=""
        />
      ) : (
        <Button
          label="Save as a new view"
          size="sm"
          variant="secondary"
          onClick={() => open('new')}
          data-save-view=""
        />
      )}
    </>
  )

  const items = [
    ...(saved?.mine === true
      ? [{ label: 'Rename or share view', onClick: () => open('edit') }]
      : []),
    { label: 'Save as a new view', onClick: () => open('new') },
    ...(saved?.mine === true
      ? [
          {
            label: 'Delete view',
            onClick: () => setAsking('delete'),
            variant: 'destructive' as const,
          },
        ]
      : []),
  ]

  const editing = asking === 'edit'
  const dialogs = (
    <>
      <ActionDialog
        open={asking === 'new' || editing}
        title={editing ? 'Rename or share view' : 'Save view'}
        description="A view keeps the filters, the order, the columns and the row height. Everyone sees only the requests that they may read."
        onClose={() => setAsking(undefined)}
        action={{
          label: 'Save view',
          disabled: name.trim() === '',
          onAction: () =>
            attempt(async () => {
              if (editing && saved !== undefined) {
                // The name and the team only: what differs in the list is saved by its own button.
                const { query, columns, sort, order, density } = saved
                await updateView(
                  {
                    name: name.trim(),
                    query,
                    columns,
                    ...(sort === undefined ? {} : { sort }),
                    ...(order === undefined ? {} : { order }),
                    ...(density === undefined ? {} : { density }),
                    ...(team === ONLY_ME ? {} : { team }),
                  },
                  saved.id
                )
                toast({ body: `View “${name.trim()}” saved` })
                return
              }
              const made = await createView(draft(name.trim(), team))
              settings.reset()
              props.onOpen(made.id)
              toast({
                body:
                  team === ONLY_ME
                    ? `View “${made.name}” saved`
                    : `View “${made.name}” saved and shared with ${humanize(team)}`,
              })
            }),
        }}
      >
        <TextInput label="Name" isRequired value={name} onChange={setName} hasAutoFocus />
        <Selector
          label="Who sees it"
          value={team}
          onChange={setTeam}
          hasSearch={teams.length > 8}
          options={[
            { value: ONLY_ME, label: 'Only me' },
            ...teams.map((each) => ({ value: each, label: `Team: ${humanize(each)}` })),
          ]}
          data-view-team=""
        />
      </ActionDialog>
      <Confirm
        open={asking === 'delete'}
        title={`Delete the view “${saved?.name ?? ''}”?`}
        description={
          saved?.team === undefined
            ? 'The requests are not affected.'
            : `${humanize(saved.team)} loses it too. The requests are not affected.`
        }
        actionLabel="Delete view"
        onClose={() => setAsking(undefined)}
        onAction={() =>
          void attempt(() => deleteView(saved?.id ?? '')).then((problem) => {
            if (problem === undefined) props.onLeave()
            toast({ body: problem?.message ?? 'View deleted' })
          })
        }
      />
    </>
  )
  return { bar, items, dialogs }
}
