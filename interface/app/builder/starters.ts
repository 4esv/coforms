// Issue #232, #294, ID-4, AC-2: who may start the form, and its link. Adding
// a starter makes two grants: `instance.start` on the flow, and the first
// answer of the first step.

import { el, press } from './dom.js'
import { grantOutcome, grantStart } from './grants.js'
import { principalOfStarter, splitList } from './model.js'
import { type Builder, input, messageOf, nameOf, row } from './state.js'

export function renderStarters(builder: Builder): HTMLElement {
  const href = `/?flow=${encodeURIComponent(builder.slug)}`
  const { starters, directory } = builder
  const add = async (text: string): Promise<void> => {
    const principal = principalOfStarter(text)
    const first = builder.model.steps[0]
    if (principal === '' || first === undefined) {
      builder.starterMessage = 'Name a person, a group or a team first.'
      builder.render()
      return
    }
    try {
      await grantStart(builder, principal)
      await grantOutcome(builder, {
        step: first.key,
        target: 'starter',
        principal,
        outcome: splitList(first.outcomes)[0] ?? 'submit',
      })
      if (!builder.starters.includes(principal)) builder.starters.push(principal)
      builder.starterMessage = `Added ${nameOf(builder, principal)}.`
      const typed = builder.root.querySelector<HTMLInputElement>('[data-starter-input]')
      if (typed !== null) typed.value = ''
    } catch (error: unknown) {
      builder.starterMessage = messageOf(error)
    }
    builder.render()
  }
  const known = [...directory.teams, ...directory.groups, ...directory.users].filter(
    (entry) => !starters.includes(entry.target.replace(/^user:/, ''))
  )
  return el(
    'section',
    { class: 'b-starters', key: 'starters', id: 'starters', dataset: { starters: '' } },
    el('h2', {}, 'Who can start it'),
    el('p', {}, 'They open ', el('a', { href, dataset: { starterLink: '' } }, href), '.'),
    el(
      'ul',
      { class: 'b-chips', dataset: { starterList: '' } },
      starters.length === 0
        ? el('li', { dataset: { startersEmpty: '' } }, 'Nobody yet, except people who may build.')
        : starters.map((principal) =>
            el(
              'li',
              { class: 'b-chip', key: principal, dataset: { starterPrincipal: principal } },
              nameOf(builder, principal)
            )
          )
    ),
    known.length === 0
      ? null
      : row(
          'Add someone',
          el(
            'select',
            {
              value: '',
              dataset: { pickStarter: '' },
              onChange: (event) => {
                const { value } = event.currentTarget as HTMLSelectElement
                if (value !== '') void add(value)
              },
            },
            el('option', { value: '' }, 'Choose a team, a group or a person'),
            known.map((entry) => el('option', { value: entry.target }, entry.name))
          )
        ),
    el(
      'div',
      { class: 'b-actions' },
      row(
        known.length === 0 ? 'Add someone' : 'Or by id',
        input({
          value: '',
          where: 'starters/add',
          dataset: { starterInput: '' },
          placeholder: 'user:<id>, group:<id> or team:<name>',
        })
      ),
      press({
        label: 'Add',
        dataset: { addStarter: '' },
        onClick: () =>
          void add(
            builder.root.querySelector<HTMLInputElement>('[data-starter-input]')?.value ?? ''
          ),
      })
    ),
    el(
      'p',
      { class: 'status', role: 'status', dataset: { starterStatus: '' } },
      builder.starterMessage
    )
  )
}
