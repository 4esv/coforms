// Issue #224, #290, DF-1: create a form. The title comes first and the
// address follows it until the person writes one of their own.

import { createFlow } from '../../client/client.js'
import { reasonOf } from '../format.js'
import { navigate } from '../router.js'
import type { PageContext } from '../shell.js'
import { button, field, h } from '../ui.js'

/** An address from a title: "Leave request (EU)" is "leave-request-eu". */
export function slugFrom(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export async function render(ctx: PageContext): Promise<void> {
  getStarted(ctx, true)
}

/** The create form, or the first page of an empty organization. */
export function getStarted(ctx: PageContext, creating: boolean): void {
  const heading = creating ? 'Create a flow' : 'Build your first flow'
  ctx.title(heading)
  const title = h('input', {
    type: 'text',
    id: 'flow-title',
    name: 'title',
    autocomplete: 'off',
    placeholder: 'Leave request',
  })
  const slug = h('input', {
    type: 'text',
    id: 'flow-slug',
    name: 'slug',
    required: true,
    autocomplete: 'off',
    attributes: { autocapitalize: 'none', spellcheck: 'false' },
  })
  let own = false
  title.addEventListener('input', () => {
    if (!own) slug.value = slugFrom(title.value)
  })
  slug.addEventListener('input', () => {
    own = slug.value !== ''
  })
  const status = h('p', { class: 'status', role: 'status' })
  ctx.host.append(
    h('h1', null, heading),
    h(
      'p',
      { class: 'lead' },
      'A flow is a form that moves through steps, from the person who fills it to the people who approve it.'
    ),
    h(
      'form',
      {
        class: 'create-flow',
        onSubmit: (event) => {
          event.preventDefault()
          const value = slug.value.trim()
          if (value === '') return
          const name = title.value.trim()
          void createFlow(name === '' ? { slug: value } : { slug: value, title: name })
            .then(() => navigate(`/?flow=${encodeURIComponent(value)}&builder=1`))
            .catch((error: unknown) => {
              status.textContent = reasonOf(error)
            })
        },
      },
      field({ label: 'Title', control: title }),
      field({ label: 'Address', control: slug, hint: 'It stays the same when the title changes.' }),
      button({
        label: creating ? 'Create flow' : 'Create your first flow',
        kind: 'primary',
        type: 'submit',
      }),
      status
    )
  )
}
