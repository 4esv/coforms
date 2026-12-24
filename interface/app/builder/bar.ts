// Issue #294, A4, DF-2, DF-3: the bar over the builder: what this form is,
// whether the edits are saved, who else is here, and the commands.

import { ply } from '../ui.js'
import { el, press } from './dom.js'
import { renderPeople } from './presence.js'
import { publish } from './publish.js'
import { type Builder, placeOfPath } from './state.js'
import type { SaveState } from './sync.js'

/** The state of the edits in words that are true now (A4, I16). */
export function stateWords(
  state: SaveState,
  options: {
    readonly offline: boolean
    /** Whether an edit is not on the server yet. */
    readonly waiting: boolean
    readonly conflicts: number
    readonly reason: string
  }
): string {
  switch (state) {
    case 'saving':
      return 'Saving'
    case 'offline':
      return options.waiting
        ? 'Offline. Your edits stay on this device until they are saved'
        : 'Offline. Everything is saved'
    case 'refused':
      return `Not saved: ${options.reason}`
    case 'conflict':
      return `Conflict: ${options.conflicts} ${options.conflicts === 1 ? 'place needs' : 'places need'} your choice. The rest is saved`
    default:
      return options.offline ? 'Offline. Everything is saved' : 'Saved'
  }
}

export function renderBar(builder: Builder): HTMLElement {
  const { sync } = builder
  const state = sync.state()
  const conflicts = sync.conflicts()
  const first = conflicts[0]
  return el(
    'header',
    { class: 'b-bar', key: 'bar' },
    el(
      'div',
      { class: 'b-heading', key: 'heading' },
      el('h1', { dataset: { builderTitle: '' } }, builder.title),
      el(
        'p',
        {
          class: `b-state small is-${state}`,
          role: 'status',
          dataset: { saveState: state },
        },
        stateWords(state, {
          offline: builder.mode === 'offline',
          waiting: sync.pending(),
          conflicts: conflicts.length,
          reason: sync.reason(),
        })
      ),
      first === undefined
        ? null
        : press({
            label: 'Show me',
            kind: 'quiet',
            dataset: { showConflict: '' },
            onClick: () => {
              const place = placeOfPath(first.path)
              const at = /^step:([^/]+)(?:\/field:([^/]+))?/.exec(place)
              if (at?.[1] === undefined) {
                builder.tab = 'flow'
                builder.sheet = true
                builder.render()
              } else builder.select(at[1], at[2], at[2] === undefined ? 'step' : 'field')
              builder.root.querySelector('[data-conflict]')?.scrollIntoView?.({ block: 'center' })
            },
          })
    ),
    renderPeople(builder),
    el(
      'div',
      { class: 'b-commands', key: 'commands' },
      press({
        label: 'Undo',
        icon: 'undo',
        iconOnly: true,
        kind: 'quiet',
        disabled: !builder.canUndo(),
        dataset: { undo: '' },
        onClick: builder.undo,
      }),
      press({
        label: 'Redo',
        icon: 'undo',
        iconOnly: true,
        kind: 'quiet',
        class: 'b-redo',
        disabled: !builder.canRedo(),
        dataset: { redo: '' },
        onClick: builder.redo,
      }),
      press({
        label: 'Form settings',
        kind: 'quiet',
        dataset: { openFlow: '' },
        onClick: () => {
          builder.tab = 'flow'
          builder.sheet = true
          builder.render()
        },
      }),
      press({
        label: 'Dry run',
        kind: 'quiet',
        pressed: builder.dry.open,
        dataset: { dryRun: '' },
        onClick: () => {
          builder.dry.open = !builder.dry.open
          builder.render()
        },
      }),
      press({
        label: 'Save',
        kind: 'quiet',
        dataset: { save: '' },
        onClick: () => {
          builder.message = ''
          void sync.flush().then(() => {
            const now = sync.state()
            builder.message = now === 'saved' ? 'Saved' : ''
            builder.render()
          })
        },
      }),
      press({
        label: 'Publish',
        kind: 'primary',
        dataset: { publish: '' },
        onClick: () => void publish(builder),
      })
    )
  )
}

/** The lines under the bar: the last answer, the publication, what others did, and the reach of an edit. */
export function renderLines(builder: Builder): readonly (HTMLElement | null)[] {
  return [
    el(
      'p',
      {
        class: 'b-line',
        key: 'message',
        role: 'status',
        hidden: builder.message === '',
        dataset: { builderStatus: '' },
      },
      builder.message
    ),
    el(
      'p',
      {
        class: 'b-line',
        key: 'published',
        hidden: builder.published === '',
        dataset: { published: '' },
      },
      builder.published
    ),
    el(
      'p',
      {
        class: 'b-line small muted',
        key: 'notice',
        role: 'status',
        hidden: builder.notice === '',
        dataset: { flowChanged: builder.notice === '' ? '' : 'refreshed' },
      },
      builder.notice
    ),
    builder.build
      ? null
      : el(
          'p',
          { class: 'b-line', key: 'edit only', dataset: { editOnly: '' } },
          'You can change labels and options here. Changing steps, fields and settings needs the permission to build (flow.build).'
        ),
    el(
      'p',
      { class: `b-line small muted ${ply(0)}`, key: 'reach' },
      builder.publishedVersion === undefined
        ? 'This is a draft. Nobody can fill it in until you publish it.'
        : `People fill in version ${builder.publishedVersion}. Your edits reach them when you publish.`
    ),
  ]
}
