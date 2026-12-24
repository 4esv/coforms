// Issue #228, #252, #269, #290, ID-4, ID-6, AS-1, AS-4, AS-6, I8, I14: the
// people, the groups and the teams, one tab each. The directory is an
// administrator's read; everyone reads the teams. The server authorizes each
// read and each change, and the page shows its answer (A9).

import {
  appendOperation,
  type CreatedUser,
  createUser,
  type DirectoryUser,
  listGroups,
  listTeams,
  listUsers,
  type Operation,
} from '../../client/client.js'
import type { JsonValue } from '../form.js'
import { reasonOf } from '../format.js'
import { reload } from '../router.js'
import type { PageContext } from '../shell.js'
import { avatar, button, type Child, field, h, type Person, tabs } from '../ui.js'

/** The versioned event type of a team change (AS-6, I14). */
const TEAM_CHANGED = 'config.team.changed@1'

const items = [
  { key: 'users', label: 'Users', href: '/?users=1' },
  { key: 'groups', label: 'Groups', href: '/?groups=1' },
  { key: 'teams', label: 'Teams', href: '/?teams=1' },
] as const

export async function render(ctx: PageContext): Promise<void> {
  const current = items.find((item) => ctx.url.searchParams.get(item.key) === '1')?.key ?? 'teams'
  const shown = items.filter(
    (item) => item.key === 'teams' || item.key === current || ctx.can('org.grants')
  )
  ctx.title('People')
  ctx.host.append(h('h1', null, 'People'))
  if (shown.length > 1) {
    ctx.host.append(
      tabs(
        shown.map((item) => ({ ...item, dataset: { [item.key]: '' } })),
        current
      )
    )
  }
  if (current === 'users') await renderUsers(ctx)
  else if (current === 'groups') await renderGroups(ctx)
  else await renderTeams(ctx)
}

/** A read that the server refused, with its reason (I8). */
function refused(name: string, error: unknown): HTMLElement {
  return h('p', { class: 'status', dataset: { [name]: '' } }, reasonOf(error))
}

async function renderUsers(ctx: PageContext): Promise<void> {
  const { host } = ctx
  const heading = h('h2', null, 'Users')
  let users: readonly DirectoryUser[]
  try {
    users = await listUsers()
  } catch (error: unknown) {
    host.append(heading, refused('usersRefused', error))
    return
  }
  const list = h('ul', { class: 'people users', dataset: { userList: '' } })
  const show = (entries: readonly DirectoryUser[]): void => {
    list.replaceChildren(
      ...(entries.length === 0
        ? [h('li', { class: 'empty' }, 'The directory holds no user yet.')]
        : entries.map((entry) =>
            h(
              'li',
              { dataset: { userRow: '' } },
              avatar(entry),
              h(
                'div',
                { class: 'person-body' },
                h('strong', { dataset: { userName: '' } }, entry.displayName),
                h('span', { class: 'muted', dataset: { userEmailAddress: '' } }, entry.email),
                h('code', { class: 'muted', dataset: { userId: '' } }, entry.id)
              ),
              h('span', { class: 'chip', dataset: { userStatus: '' } }, entry.status)
            )
          ))
    )
  }
  show(users)

  const email = h('input', {
    type: 'email',
    name: 'email',
    required: true,
    autocomplete: 'off',
    dataset: { userEmail: '' },
  })
  const name = h('input', {
    type: 'text',
    name: 'displayName',
    required: true,
    autocomplete: 'off',
    dataset: { userDisplayName: '' },
  })
  const status = h('p', { class: 'status', role: 'status' })
  const created = h('section', { class: 'created-user' })
  const submit = async (): Promise<void> => {
    const address = email.value.trim()
    const displayName = name.value.trim()
    if (address === '' || displayName === '') return
    try {
      const user = await createUser({ email: address, displayName, sendInvite: false })
      status.textContent = `Created ${user.displayName}`
      created.replaceChildren(...createdUser(user))
      email.value = ''
      name.value = ''
    } catch (error: unknown) {
      status.textContent = reasonOf(error)
      return
    }
    // The created user is shown either way; the list refreshes on the next visit.
    await listUsers()
      .then(show)
      .catch(() => undefined)
  }
  host.append(
    heading,
    list,
    h(
      'form',
      {
        class: 'create-user panel',
        onSubmit: (event) => {
          event.preventDefault()
          void submit()
        },
      },
      h('h3', null, 'Add a person'),
      field({ label: 'Display name', control: name }),
      field({ label: 'Email', control: email }),
      button({ label: 'Create user', type: 'submit', dataset: { createUser: '' } }),
      status,
      created
    )
  )
}

/**
 * The user the create call made, with the one-time temporary password (ID-6,
 * ADR 0012). The server keeps no copy, so the page shows it once.
 */
function createdUser(user: CreatedUser): readonly HTMLElement[] {
  const copy = button({
    label: 'Copy password',
    icon: 'copy',
    dataset: { copyPassword: '' },
    onClick: () => {
      const { clipboard } = navigator
      if (clipboard === undefined) {
        copy.disabled = true
        copy.textContent = 'Copy unavailable'
        return
      }
      void clipboard
        .writeText(user.temporaryPassword)
        .then(() => {
          copy.textContent = 'Copied'
        })
        .catch(() => {
          copy.textContent = 'Copy failed'
        })
    },
  })
  return [
    h('h3', null, `Created ${user.displayName}`),
    h(
      'p',
      { class: 'warning', dataset: { passwordOnce: '' } },
      'This password is shown once. Copy it now and hand it to the user; it cannot be shown again.'
    ),
    h('p', null, 'User id ', h('code', { dataset: { createdId: '' } }, user.id)),
    h(
      'p',
      null,
      'Temporary password ',
      h('code', { dataset: { createdPassword: '' } }, user.temporaryPassword)
    ),
    copy,
  ]
}

async function renderGroups(ctx: PageContext): Promise<void> {
  const heading = h('h2', null, 'Groups')
  try {
    const groups = await listGroups()
    ctx.host.append(
      heading,
      h(
        'ul',
        { class: 'people groups', dataset: { groupList: '' } },
        groups.length === 0
          ? h('li', { class: 'empty' }, 'The directory holds no group yet.')
          : groups.map((group) =>
              h(
                'li',
                { class: 'people-set', dataset: { groupRow: group.id } },
                h(
                  'div',
                  { class: 'people-set-head' },
                  h('strong', { dataset: { groupName: '' } }, group.name),
                  h('span', { class: 'muted small' }, `${group.members.length} members`),
                  h('code', { class: 'muted', dataset: { groupId: '' } }, group.id)
                ),
                h(
                  'ul',
                  { class: 'members', dataset: { groupMembers: '' } },
                  group.members.map((member) =>
                    h(
                      'li',
                      { dataset: { groupMember: member.id } },
                      avatar(member),
                      h('span', null, member.displayName),
                      h('span', { class: 'muted small' }, member.email)
                    )
                  )
                )
              )
            )
      )
    )
  } catch (error: unknown) {
    ctx.host.append(heading, refused('groupsRefused', error))
  }
}

/** The member a team names, as a control: a choice where the people are known. */
function memberControl(people: readonly Person[]): HTMLInputElement | HTMLSelectElement {
  const list = h(
    'datalist',
    { id: 'team-people' },
    people.map((person) => h('option', { value: person.id }, person.displayName))
  )
  if (people.length > 0 && document.getElementById('team-people') === null) {
    document.body.appendChild(list)
  }
  return h('input', {
    type: 'text',
    name: 'member',
    required: true,
    placeholder: 'user:<id> or group:<id>',
    autocomplete: 'off',
    aria: { label: 'Member to add' },
    attributes: { list: people.length > 0 ? 'team-people' : undefined },
    dataset: { teamMemberId: '' },
  })
}

async function renderTeams(ctx: PageContext): Promise<void> {
  const { host } = ctx
  const status = h('p', { class: 'status', role: 'status', dataset: { teamStatus: '' } })
  const change = async (payload: Record<string, JsonValue>): Promise<void> => {
    const operation: Operation = {
      id: ctx.ids(),
      type: TEAM_CHANGED,
      at: ctx.clock(),
      actor: ctx.actor,
      payload,
    }
    try {
      await appendOperation(operation)
      status.textContent = ''
      reload()
    } catch (error: unknown) {
      status.textContent = reasonOf(error)
    }
  }
  const team = h('input', {
    type: 'text',
    name: 'team',
    required: true,
    autocomplete: 'off',
    dataset: { teamName: '' },
  })
  const create = h(
    'form',
    {
      class: 'inline-form',
      dataset: { teamForm: '' },
      onSubmit: (event) => {
        event.preventDefault()
        const name = team.value.trim()
        if (name !== '') void change({ team: name, change: 'created' })
      },
    },
    field({ label: 'New team', control: team }),
    button({ label: 'Create team', type: 'submit', dataset: { teamCreate: '' } })
  )
  host.append(h('h2', null, 'Teams'), status)
  try {
    const [teams, names, people] = await Promise.all([listTeams(), ctx.names(), ctx.people()])
    const rows: Child =
      teams.length === 0
        ? h('li', { class: 'empty' }, 'No team yet.')
        : teams.map((entry) => {
            const member = memberControl(people)
            return h(
              'li',
              { class: 'people-set', dataset: { teamRow: entry.name } },
              h(
                'div',
                { class: 'people-set-head' },
                h('strong', { dataset: { teamTitle: '' } }, entry.name),
                h('span', { class: 'muted small' }, `${entry.members.length} members`)
              ),
              h(
                'ul',
                { class: 'members', dataset: { teamMembers: '' } },
                entry.members.map((id) =>
                  h(
                    'li',
                    { dataset: { teamMember: id } },
                    avatar({ id, displayName: names[id] ?? id }),
                    names[id] === undefined ? h('code', null, id) : h('span', null, names[id]),
                    button({
                      label: 'Remove',
                      kind: 'quiet',
                      dataset: { teamRemove: '' },
                      onClick: () => {
                        void change({ team: entry.name, change: 'member-removed', member: id })
                      },
                    })
                  )
                )
              ),
              h(
                'form',
                {
                  class: 'inline-form',
                  dataset: { teamAddForm: '' },
                  onSubmit: (event) => {
                    event.preventDefault()
                    const id = member.value.trim()
                    if (id !== '') {
                      void change({ team: entry.name, change: 'member-added', member: id })
                    }
                  },
                },
                member,
                button({ label: 'Add member', type: 'submit', dataset: { teamAdd: '' } })
              )
            )
          })
    host.append(h('ul', { class: 'people teams', dataset: { teamList: '' } }, rows))
  } catch (error: unknown) {
    status.dataset.teamsRefused = ''
    status.textContent = reasonOf(error)
  }
  host.append(create)
}
