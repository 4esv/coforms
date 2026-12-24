// Issue #294, DF-1, S01, A9: a new form. The person names it and picks a
// starting shape; the builder opens on a first draft that already runs from
// the first step to the last. The server creates the flow and checks the draft.

import { createFlow, listFlows, writeDraft } from '../../client/client.js'
import { ply } from '../ui.js'
import { el } from './dom.js'
import type { Definition } from './merge.js'
import { input, messageOf } from './state.js'

const STARTER = [{ starter: 'starter' }]
const text = (key: string, label: string, required = false): Definition => ({
  key,
  control: 'text',
  label,
  ...(required ? { required: true } : {}),
})
const long = (key: string, label: string): Definition => ({ key, control: 'long-text', label })

const REQUEST: Definition = {
  key: 'request',
  targets: STARTER,
  fields: [text('subject', 'What do you need?', true), long('reason', 'Why do you need it?')],
  editable: ['subject', 'reason'],
  outcomes: ['submit'],
}

const decision = (key: string): Definition => ({
  key,
  targets: STARTER,
  fields: [long(`${key}_note`, 'Note')],
  editable: [`${key}_note`],
  outcomes: ['approve', 'reject', 'send_back'],
  // A rejection ends the submission (WF-2, ADR 0018); without this it would go on.
  transitions: { reject: { end: 'rejected', comment: 'required' } },
})

export type Shape = {
  readonly key: string
  readonly label: string
  /** The steps a person reads, in order. */
  readonly steps: readonly string[]
  /** The first draft; absent keeps the one that the server gives a new flow. */
  readonly definition?: Definition
}

/** The starting shapes. The people of the later steps are the author's to name. */
export const SHAPES: readonly Shape[] = [
  { key: 'blank', label: 'Blank', steps: ['One empty step'] },
  {
    key: 'request',
    label: 'Request and approve',
    steps: ['Request', 'Approval'],
    definition: { schemaVersion: 2, steps: [REQUEST, decision('approval')] },
  },
  {
    key: 'review',
    label: 'Request, review, approve',
    steps: ['Request', 'Review', 'Approval'],
    definition: { schemaVersion: 2, steps: [REQUEST, decision('review'), decision('approval')] },
  },
  {
    key: 'report',
    label: 'Report',
    steps: ['Report', 'Follow up'],
    definition: {
      schemaVersion: 2,
      steps: [
        {
          key: 'report',
          targets: STARTER,
          fields: [
            { key: 'happened_on', control: 'date', label: 'When did it happen?', required: true },
            text('place', 'Where?'),
            { ...long('description', 'What happened?'), required: true },
            { key: 'attachment', control: 'file', label: 'Picture or document' },
          ],
          editable: ['happened_on', 'place', 'description', 'attachment'],
          outcomes: ['submit'],
        },
        {
          key: 'follow_up',
          targets: STARTER,
          fields: [long('action_taken', 'What was done about it?')],
          editable: ['action_taken'],
          outcomes: ['done'],
        },
      ],
    },
  },
]

/** The address of a flow from its title: "Course overload" is `course-overload`. */
export function slugOf(title: string, taken: readonly string[] = []): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '')
  if (slug === '' || !taken.includes(slug)) return slug
  let number = 2
  while (taken.includes(`${slug}-${number}`)) number += 1
  return `${slug}-${number}`
}

export interface CreateOptions {
  readonly root: HTMLElement
  /** Whether the installation has no flow yet. */
  readonly first: boolean
  /** Open the builder of the new flow. */
  readonly open: (href: string) => void
}

/** Show the page that makes a new form. */
export function renderCreate(options: CreateOptions): void {
  let taken: readonly string[] = []
  void listFlows()
    .then((flows) => {
      taken = flows.map((flow) => flow.slug)
    })
    .catch(() => undefined)
  const status = el('p', { class: 'field-error', role: 'alert', dataset: { createStatus: '' } })
  const title = input({
    value: '',
    where: 'new/title',
    dataset: {},
    placeholder: 'Course overload request',
    onInput: (value) => {
      if (!named) slug.value = slugOf(value, taken)
      showAddress()
    },
  })
  title.id = 'flow-title'
  title.name = 'title'
  let named = false
  const slug = input({
    value: '',
    where: 'new/slug',
    class: 'b-code',
    dataset: {},
    onInput: (value) => {
      named = value.trim() !== ''
      showAddress()
    },
  })
  slug.id = 'flow-slug'
  slug.name = 'slug'
  // The title gives the address. A person who wants another one opens it, once, before the form exists.
  const shown = el('span', { class: 'b-code', dataset: { address: '' } })
  const own = el(
    'label',
    { hidden: true },
    'Address',
    el(
      'span',
      { class: 'hint' },
      'Small letters, digits and dashes. It stays once the form exists.'
    ),
    slug
  )
  const change = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-quiet',
      dataset: { editAddress: '' },
      onClick: () => {
        own.hidden = false
        address.hidden = true
        slug.focus()
      },
    },
    'Change'
  )
  const words = el('span', {})
  const address = el('p', { class: 'b-address small muted' }, words, shown, change)
  const showAddress = (): void => {
    const own = slug.value.trim()
    words.textContent = own === '' ? 'Its link comes from the title.' : 'Its link ends in '
    shown.textContent = own
  }
  showAddress()
  const label = options.first ? 'Create your first form' : 'Create form'
  const submit = el('button', { type: 'submit', class: 'btn btn-primary' }, label)
  const create = async (form: HTMLFormElement): Promise<void> => {
    const chosen = new FormData(form).get('shape')
    const shape = SHAPES.find((entry) => entry.key === chosen)
    const value = slug.value.trim() || slugOf(title.value, taken)
    if (value === '') {
      status.textContent = 'Name the form first.'
      return
    }
    submit.disabled = true
    status.textContent = ''
    try {
      const made = await createFlow({
        slug: value,
        ...(title.value.trim() === '' ? {} : { title: title.value.trim() }),
      })
      if (shape?.definition !== undefined) {
        try {
          await writeDraft({ version: made.version, definition: shape.definition }, value)
        } catch (error: unknown) {
          const href = `/?flow=${encodeURIComponent(value)}&builder=1`
          status.replaceChildren(
            `The form was made without its first draft: ${messageOf(error)} `,
            el('a', { href }, 'Open it')
          )
          return
        }
      }
      options.open(`/?flow=${encodeURIComponent(value)}&builder=1`)
    } catch (error: unknown) {
      status.textContent = messageOf(error)
      submit.disabled = false
    }
  }
  options.root.append(
    el('h1', {}, options.first ? 'Build your first form' : 'New form'),
    el(
      'form',
      {
        class: 'create-flow',
        onSubmit: (event) => {
          event.preventDefault()
          void create(event.currentTarget as HTMLFormElement)
        },
      },
      el('label', {}, 'Title', title),
      address,
      own,
      el(
        'fieldset',
        { class: 'b-shapes' },
        el('legend', {}, 'Start from'),
        SHAPES.map((shape, index) =>
          el(
            'label',
            { class: 'inline b-shape' },
            el('input', {
              type: 'radio',
              name: 'shape',
              value: shape.key,
              checked: index === 0,
              dataset: { shape: shape.key },
            }),
            el(
              'span',
              { class: 'b-shape-body' },
              el('span', { class: 'b-shape-name' }, shape.label),
              el(
                'span',
                { class: 'b-shape-steps small' },
                shape.steps.map((step, at) =>
                  el('span', { class: `b-shape-step ${ply(at)}` }, step)
                )
              )
            )
          )
        )
      ),
      status,
      submit
    )
  )
}
