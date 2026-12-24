// #220, I14, A4: the title line of the builder. A press on the pencil asks for
// another title, and the change goes to the log at once: it is no part of the draft.

import { RequestRefused, renameFlow } from '../../client/client.js'
import { dialog, field, h, toast } from '../ui.js'
import { el, press } from './dom.js'
import type { Builder } from './state.js'

/** The title, and the button that changes it. */
export function renderTitle(builder: Builder): HTMLElement {
  return el(
    'div',
    { class: 'b-title' },
    el('h1', { dataset: { builderTitle: '' } }, builder.title),
    press({
      label: 'Rename this form',
      icon: 'edit',
      iconOnly: true,
      kind: 'quiet',
      class: 'b-rename',
      dataset: { rename: '' },
      onClick: () => void rename(builder),
    })
  )
}

async function rename(builder: Builder): Promise<void> {
  const input = h('input', { type: 'text', value: builder.title, maxLength: 120 })
  input.dataset.renameTitle = ''
  const body = h('div', null, field({ label: 'Title', control: input }))
  const refuse = (error: string): false => {
    body.replaceChildren(field({ label: 'Title', control: input, error }))
    input.focus()
    return false
  }
  const save = async (): Promise<boolean> => {
    const title = input.value.trim()
    if (title === '') return refuse('Give the form a title.')
    if (title === builder.title) return true
    try {
      builder.title = (await renameFlow({ title }, builder.slug)).title
    } catch (error) {
      return refuse(
        error instanceof RequestRefused
          ? error.message
          : 'Not renamed: the server did not answer. Try again.'
      )
    }
    builder.render()
    toast(`Renamed to ${builder.title}.`)
    return true
  }
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    input.closest('dialog')?.querySelector<HTMLButtonElement>('[data-rename-save]')?.click()
  })
  const answer = dialog({
    title: 'Rename this form',
    body,
    actions: [
      { label: 'Cancel' },
      {
        label: 'Rename',
        value: 'saved',
        kind: 'primary',
        check: save,
        dataset: { renameSave: '' },
      },
    ],
  })
  input.select()
  await answer
}
