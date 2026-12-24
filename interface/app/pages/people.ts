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
  type Team,
} from '../../client/client.js'
import type { JsonValue } from '../form.js'
import { reasonOf } from '../format.js'
import { type Listed, personPicker } from '../picker.js'
import { reload } from '../router.js'
import type { PageContext } from '../shell.js'
import {
  avatar,
  button,
  type Child,
  empty,
  field,
  h,
  linkButton,
  menu,
  tabs,
  toast,
} from '../ui.js'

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
  const heading = h('h2', { class: 'sr-only' }, 'Users')
  let users: readonly DirectoryUser[]
  try {
    users = await listUsers()
  } catch (error: unknown) {
    host.append(
      heading,
      ctx.can('org.grants')
        ? refused('usersRefused', error)
        : empty({
            title: 'Only an administrator sees everyone',
            body: 'You can still see who is in each team.',
            action: linkButton({ label: 'Show the teams', href: '/?teams=1' }),
            dataset: { usersRefused: '' },
          })
    )
    return
  }
  // The teams of a person are a help on the row; the list shows without them.
  const teams = await listTeams().catch((): readonly Team[] => [])
  const list = h('ul', { class: 'people users', dataset: { userList: '' } })
  const find = h('input', {
    type: 'search',
    placeholder: 'Name, title or team',
    aria: { label: 'Find a person' },
    dataset: { userFind: '' },
  })
  const show = (): void => {
    const text = find.value.trim().toLowerCase()
    const found = users.filter((user) =>
      [user.displayName, user.title, user.email, ...teamsOf(user.id, teams)]
        .join(' ')
        .toLowerCase()
        .includes(text)
    )
    list.replaceChildren(
      ...(found.length === 0
        ? [
            h(
              'li',
              { class: 'empty' },
              users.length === 0 ? 'The directory holds no user yet.' : 'Nobody matches.'
            ),
          ]
        : found.map((user) => userRow(user, teamsOf(user.id, teams))))
    )
  }
  find.addEventListener('input', show)
  show()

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
      status.textContent = `${user.displayName} is in the directory`
      created.replaceChildren(...createdUser(user))
      email.value = ''
      name.value = ''
    } catch (error: unknown) {
      status.textContent = reasonOf(error)
      return
    }
    // The created user is shown either way; the list refreshes on the next visit.
    try {
      users = await listUsers()
      show()
    } catch {}
  }
  host.append(
    heading,
    ...(users.length > 8 ? [find] : []),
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
      field({ label: 'Name', control: name }),
      field({ label: 'Email', control: email }),
      button({ label: 'Add person', type: 'submit', dataset: { createUser: '' } }),
      status,
      created
    )
  )
}

/** The names of the teams that hold a person (AS-6). */
function teamsOf(id: string, teams: readonly Team[]): readonly string[] {
  return teams.filter((team) => team.members.includes(id)).map((team) => team.name)
}

/** One person: who they are, where they belong and what they have open. The id is for a developer. */
function userRow(user: DirectoryUser, teams: readonly string[]): HTMLElement {
  const { holding = 0, waiting = 0 } = user
  return h(
    'li',
    { dataset: { userRow: '' } },
    avatar(user),
    h(
      'div',
      { class: 'person-body' },
      h('strong', { dataset: { userName: '' } }, user.displayName),
      user.title === undefined ? null : h('span', { dataset: { userTitle: '' } }, user.title),
      teams.length === 0
        ? null
        : h('span', { class: 'muted small', dataset: { userTeams: '' } }, `In ${teams.join(', ')}`),
      h('span', { class: 'muted small', dataset: { userEmailAddress: '' } }, user.email)
    ),
    h(
      'span',
      { class: 'person-work', dataset: { userWork: '' } },
      holding + waiting === 0
        ? h('span', { class: 'muted' }, 'Nothing open')
        : [
            holding === 0 ? null : h('span', null, h('b', null, holding), ' open'),
            waiting === 0 ? null : h('span', null, h('b', null, waiting), ' waiting'),
          ]
    ),
    // Everyone is active until somebody is not: only the exception shows.
    h(
      'span',
      {
        class: `chip${user.status === 'active' ? '' : ' chip-warn'}`,
        hidden: user.status === 'active',
        dataset: { userStatus: '' },
      },
      user.status
    ),
    h('code', { hidden: true, dataset: { userId: '' } }, user.id),
    copyMenu(user.displayName, [
      { label: 'Copy email', text: user.email },
      { label: 'Copy id', text: user.id },
    ])
  )
}

/** What a developer or an integrator copies of an entry: its id or its address. */
function copyMenu(
  name: string,
  items: readonly { readonly label: string; readonly text: string }[]
): HTMLElement {
  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      toast(`Copied ${text}`)
    } catch {
      // Without a clipboard the text still shows, to be selected.
      toast(text)
    }
  }
  return menu(
    button({ label: `More about ${name}`, icon: 'more', iconOnly: true, kind: 'quiet' }),
    items.map(({ label, text }) => ({
      label,
      icon: 'copy' as const,
      onSelect: () => void copy(text),
    }))
  )
}

/**
 * The user the create call made, with the one-time temporary password (ID-6,
 * ADR 0012). The server keeps no copy, so the page shows it once.
 */
function createdUser(user: CreatedUser): readonly HTMLElement[] {
  // The demo directory has no passwords: a person is chosen on the sign-in page (ID-7).
  if (user.temporaryPassword === '') {
    return [
      h('p', null, `Switch person to act as ${user.displayName}.`),
      h('code', { hidden: true, dataset: { createdId: '' } }, user.id),
    ]
  }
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

/** A set of people as a card: its name, how many, and who. */
function setCard(options: {
  readonly name: string
  readonly count: number
  readonly nameDataset: string
  readonly dataset: Readonly<Record<string, string>>
  readonly tools?: Child
  readonly children: Child
}): HTMLElement {
  return h(
    'li',
    { class: 'people-set', dataset: options.dataset },
    h(
      'div',
      { class: 'people-set-head' },
      h('h3', { dataset: { [options.nameDataset]: '' } }, options.name),
      h(
        'span',
        { class: 'muted small' },
        options.count === 1 ? '1 person' : `${options.count} people`
      ),
      options.tools
    ),
    options.children
  )
}

async function renderGroups(ctx: PageContext): Promise<void> {
  const heading = h('h2', { class: 'sr-only' }, 'Groups')
  try {
    const groups = await listGroups()
    const titles = new Map((await listed(ctx)).map((person) => [person.id, person.title]))
    ctx.host.append(
      heading,
      h('p', { class: 'muted' }, 'Groups come from the directory. Change them there.'),
      h(
        'ul',
        { class: 'people sets', dataset: { groupList: '' } },
        groups.length === 0
          ? h('li', { class: 'empty' }, 'The directory holds no group yet.')
          : groups.map((group) =>
              setCard({
                name: group.name,
                count: group.members.length,
                nameDataset: 'groupName',
                dataset: { groupRow: group.id },
                tools: [
                  h('code', { hidden: true, dataset: { groupId: '' } }, group.id),
                  copyMenu(group.name, [{ label: 'Copy id', text: group.id }]),
                ],
                children: h(
                  'ul',
                  { class: 'members', dataset: { groupMembers: '' } },
                  group.members.map((member) =>
                    h(
                      'li',
                      { dataset: { groupMember: member.id } },
                      avatar(member),
                      memberBody(member.displayName, titles.get(member.id) ?? member.email)
                    )
                  )
                ),
              })
            )
      )
    )
  } catch (error: unknown) {
    ctx.host.append(heading, refused('groupsRefused', error))
  }
}

/** The people the session may name, with their titles where the directory has them. */
async function listed(ctx: PageContext): Promise<readonly Listed[]> {
  return ctx.people()
}

function memberBody(name: string, about: string | undefined): HTMLElement {
  return h(
    'span',
    { class: 'person-body' },
    h('span', null, name),
    about === undefined ? null : h('span', { class: 'muted small' }, about)
  )
}

async function renderTeams(ctx: PageContext): Promise<void> {
  const { host } = ctx
  const mayChange = ctx.can('org.teams')
  const status = h('p', { class: 'status', role: 'status', dataset: { teamStatus: '' } })
  const change = async (payload: Record<string, JsonValue>): Promise<boolean> => {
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
      return true
    } catch (error: unknown) {
      status.textContent = reasonOf(error)
      return false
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
    field({
      label: 'New team',
      control: team,
      hint: 'A form can send a step to a team by this name.',
    }),
    button({ label: 'Create team', type: 'submit', dataset: { teamCreate: '' } })
  )
  host.append(h('h2', { class: 'sr-only' }, 'Teams'), status)
  try {
    const [teams, names, people] = await Promise.all([listTeams(), ctx.names(), listed(ctx)])
    const known = new Map(people.map((person) => [person.id, person]))
    const nameFor = (id: string): string => names[id] ?? id

    const add = async (name: string, id: string): Promise<void> => {
      if (await change({ team: name, change: 'member-added', member: id })) {
        toast(`Added ${nameFor(id)} to ${name}`)
      }
    }
    const remove = async (name: string, id: string): Promise<void> => {
      if (await change({ team: name, change: 'member-removed', member: id })) {
        toast(`Removed ${nameFor(id)} from ${name}`, {
          action: { label: 'Undo', run: () => void add(name, id) },
        })
      }
    }

    const memberRow = (name: string, id: string): HTMLElement =>
      h(
        'li',
        { dataset: { teamMember: id } },
        avatar({ id, displayName: nameFor(id) }),
        names[id] === undefined
          ? h('code', null, id)
          : memberBody(nameFor(id), known.get(id)?.title),
        mayChange
          ? button({
              label: `Remove ${nameFor(id)} from ${name}`,
              icon: 'close',
              iconOnly: true,
              kind: 'quiet',
              dataset: { teamRemove: '' },
              onClick: () => void remove(name, id),
            })
          : null
      )

    const adder = (entry: Team): HTMLElement => {
      const picker = personPicker({
        people: people.filter((person) => !entry.members.includes(person.id)),
        label: `Add a person to ${entry.name}`,
        dataset: { teamMemberId: '' },
        onPick: (person) => void add(entry.name, person.id),
      })
      return h(
        'form',
        {
          class: 'inline-form',
          dataset: { teamAddForm: '' },
          onSubmit: (event) => {
            event.preventDefault()
            const id = picker.value()
            if (id !== '') void add(entry.name, id)
          },
        },
        picker.element,
        button({ label: 'Add', type: 'submit', kind: 'quiet', dataset: { teamAdd: '' } })
      )
    }

    host.append(
      h(
        'ul',
        { class: 'people sets', dataset: { teamList: '' } },
        teams.length === 0
          ? h('li', { class: 'empty' }, 'No team yet.')
          : teams.map((entry) =>
              setCard({
                name: entry.name,
                count: entry.members.length,
                nameDataset: 'teamTitle',
                dataset: { teamRow: entry.name },
                children: [
                  h(
                    'ul',
                    { class: 'members', dataset: { teamMembers: '' } },
                    entry.members.map((id) => memberRow(entry.name, id))
                  ),
                  mayChange ? adder(entry) : null,
                ],
              })
            )
      )
    )
  } catch (error: unknown) {
    status.dataset.teamsRefused = ''
    status.textContent = reasonOf(error)
  }
  host.append(create)
}
