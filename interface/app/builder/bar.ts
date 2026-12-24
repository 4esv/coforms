// Issue #294, A4, DF-2, DF-3: the bar over the builder: what this form is,
// whether the edits are saved, who else is here, and the commands.

import { navigate } from '../router.js'
import { type IconName, icon } from '../ui.js'
import { showKeys } from './commands.js'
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
        el(
          'span',
          {},
          stateWords(state, {
            offline: builder.mode === 'offline',
            waiting: sync.pending(),
            conflicts: conflicts.length,
            reason: sync.reason(),
          })
        ),
        ' ',
        state === 'saved' || state === 'saving'
          ? el(
              'span',
              { class: 'b-reach', dataset: { reach: '' } },
              builder.publishedVersion === undefined
                ? 'not published'
                : `version ${builder.publishedVersion} is open`
            )
          : null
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
                builder.dry.open = false
                builder.preview = undefined
                builder.sheet = true
                builder.render()
              } else builder.select(at[1], at[2], at[2] === undefined ? 'step' : 'field')
              builder.root.querySelector('[data-conflict]')?.scrollIntoView?.({ block: 'center' })
            },
          })
    ),
    renderPeople(builder),
    renderCommands(builder)
  )
}

/** Undo, preview and publish stay in reach; a narrow screen keeps the rest in the menu. */
function renderCommands(builder: Builder): HTMLElement {
  const openForm = (): void => {
    builder.tab = 'flow'
    builder.sheet = true
    builder.dry.open = false
    builder.preview = undefined
    builder.render()
  }
  const preview = (): void => {
    builder.preview = builder.preview === undefined ? '' : undefined
    builder.dry.open = false
    builder.sheet = false
    builder.render()
  }
  const dryRun = (): void => {
    builder.dry.open = !builder.dry.open
    builder.preview = undefined
    builder.render()
  }
  const save = (): void => {
    builder.message = ''
    void builder.sync.flush().then(() => {
      builder.message = builder.sync.state() === 'saved' ? 'Saved' : ''
      builder.render()
    })
  }
  const item = (
    label: string,
    glyph: IconName,
    narrow: boolean,
    key: string,
    run: () => void,
    disabled = false
  ): HTMLElement =>
    el(
      'button',
      {
        type: 'button',
        class: `menu-item${narrow ? ' b-narrow' : key === 'keys' ? ' b-wide' : ''}`,
        key,
        role: 'menuitem',
        disabled,
        dataset: { menuItem: key },
        onClick: () => {
          builder.more = false
          run()
          builder.render()
        },
      },
      icon(glyph),
      label
    )
  return el(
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
      class: 'b-redo b-wide',
      disabled: !builder.canRedo(),
      dataset: { redo: '' },
      onClick: builder.redo,
    }),
    press({
      label: 'Save',
      kind: 'quiet',
      class: 'b-wide',
      dataset: { save: '' },
      onClick: save,
    }),
    press({
      label: 'Dry run',
      kind: 'quiet',
      class: 'b-wide',
      pressed: builder.dry.open,
      dataset: { dryRun: '' },
      onClick: dryRun,
    }),
    press({
      label: 'Preview',
      kind: 'quiet',
      icon: 'eye',
      class: 'b-preview-open',
      pressed: builder.preview !== undefined,
      dataset: { preview: '' },
      onClick: preview,
    }),
    press({
      label: 'Publish',
      kind: 'primary',
      dataset: { publish: '' },
      onClick: () => void publish(builder),
    }),
    el(
      'span',
      { class: 'menu b-more', dataset: { more: '' } },
      press({
        label: 'More commands',
        icon: 'more',
        iconOnly: true,
        kind: 'quiet',
        dataset: { moreOpen: '' },
        onClick: () => {
          builder.more = !builder.more
          builder.render()
        },
      }),
      builder.more
        ? el(
            'div',
            { class: 'menu-list', role: 'menu', aria: { label: 'More commands' } },
            item('Redo', 'undo', true, 'redo', builder.redo, !builder.canRedo()),
            item('Preview', 'eye', true, 'preview', preview),
            item('Dry run', 'branch', true, 'dry-run', dryRun),
            item('Form settings', 'settings', false, 'settings', openForm),
            item('Save now', 'check', true, 'save', save),
            item('Who can start it', 'people', false, 'starters', () =>
              document.getElementById('starters')?.scrollIntoView({ block: 'start' })
            ),
            item('Open the form', 'out', false, 'open', () =>
              navigate(`/?flow=${encodeURIComponent(builder.slug)}`)
            ),
            item('Keyboard', 'search', false, 'keys', () => void showKeys())
          )
        : null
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
        class: 'b-line small muted',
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
          'You can change labels and options here. Changing steps, fields and settings needs the permission to build.'
        ),
  ]
}
