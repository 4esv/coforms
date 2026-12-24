// Issue #224, #264, #294, DF-1, DF-3, DF-5, RT-2, S01, S03, A1, A4, A9, I12:
// the builder of one flow. It holds a copy of the shared draft (sync.ts),
// renders it, turns each act into an edit, and shows the other people who are
// in it. It reaches the server through the generated client only, and the
// engine decides what is valid and who may change it.

import {
  type Grant,
  listFlows,
  listGroups,
  listTeams,
  listUsers,
  RequestRefused,
  readDraft,
  readFlowGrants,
  readLog,
  readSession,
  writeDraft,
} from '../../client/client.js'
import type { Changed, Mode, Pointer, Present, Realtime } from '../realtime.js'
import { type Person, toast } from '../ui.js'
import { renderBar, renderLines } from './bar.js'
import { renderCanvas } from './canvas.js'
import { onCopy, onKey, onPaste } from './commands.js'
import { el, morphInto } from './dom.js'
import { renderDryRun } from './dryrun.js'
import { fieldOf, wordsOf } from './edits.js'
import { createHistory } from './history.js'
import { type Definition, isRecord } from './merge.js'
import { applyEdit, canBuild, readModel, startersOf } from './model.js'
import { renderPanel } from './panel.js'
import { followPointers, goTo, outline, type Pointers } from './presence.js'
import { renderPeopleOfSteps, renderPreview } from './preview.js'
import { renderStarters } from './starters.js'
import { type Builder, type Directory, nameOf, placeName, placeOf, placeOfPath } from './state.js'
import { renderStrip } from './strip.js'
import { createSync, type Held, type ServerDraft } from './sync.js'

export type ChannelHandlers = {
  readonly onMode: (mode: Mode) => void
  readonly onChanged: (change: Changed) => void
  readonly onPresence: (people: readonly Present[]) => void
  readonly onPointer: (pointer: Pointer) => void
  readonly onPoll: () => void
}

export interface BuilderOptions {
  /** The element that receives the builder. */
  readonly root: HTMLElement
  readonly slug: string
  /** The signed-in principal; a `starter` target grants reach it. */
  readonly actor: string
  readonly clock: () => number
  /** The operation ID source of the page. */
  readonly ids: () => string
  /** Open the realtime channel of the flow (RT-1, RT-2); without it the builder works alone. */
  readonly connect?: (handlers: ChannelHandlers) => Realtime
  /** The people this person may name, when the directory itself is closed to them. */
  readonly people?: () => Promise<readonly Person[]>
  /** Fires when the reader leaves the page. */
  readonly signal?: AbortSignal
  /** The pause before an edit is saved, in milliseconds. */
  readonly pauseMs?: number
}

/** What the page holds of a mounted builder. */
export interface BuilderHandle {
  /** Whether an edit is not on the server yet (A4). */
  dirty(): boolean
  /** Read the draft again and merge it in; answers whether it changed. */
  refresh(): Promise<boolean>
  /** Save what waits and stop. */
  close(): void
}

/** How long a change by another person stays marked. */
const RECENT_MS = 4000

/** Mount the builder for one flow. */
export async function mountBuilder(options: BuilderOptions): Promise<BuilderHandle> {
  const { slug, actor } = options
  // An editor without org.grants or flow.grant still opens the builder and
  // sees no starter (DF-5, S03).
  const grantsOf = (): Promise<readonly Grant[]> =>
    readFlowGrants(slug).catch((error: unknown) => {
      if (error instanceof RequestRefused && error.status === 403) return []
      throw error
    })
  const [draft, flows, grants, session] = await Promise.all([
    readDraft(slug),
    listFlows(),
    grantsOf(),
    readSession().catch(() => undefined),
  ])
  const summary = flows.find((flow) => flow.slug === slug)
  const host = el('div', { class: 'builder', dataset: { builder: '' } })
  options.root.replaceChildren(host)

  let ready = false
  // An edit renders by itself, as the person's own typing (dom.ts).
  let applying = false
  let closed = false
  let rendering = false
  let channel: Realtime | undefined
  let pointers: Pointers | undefined
  let where: string | undefined
  let stepIndex = 0
  let followed: string | undefined
  /** Who saved the draft that was read last, when the log does not name them yet (ADR 0022). */
  let savedBy: string | undefined
  const history = createHistory()

  const sync = createSync(serverDraft(draft), {
    read: async () => {
      const read = await readDraft(slug)
      savedBy = read.savedBy
      return serverDraft(read)
    },
    write: async (input) => {
      const answer = serverDraft(await writeDraft({ ...input, autosave: true }, slug))
      savedBy = undefined
      if (hasCompletion(input.definition) && !hasCompletion(answer.definition)) dropCompletion()
      return answer
    },
    // A draft kept on this device merges in before the builder exists.
    onState: () => {
      if (ready && !applying) render()
    },
    onRemote: (places) => {
      if (ready) void markRemote(places)
    },
    store: deviceStore(`coforms.builder.${actor}.${slug}`),
    ...(options.pauseMs === undefined ? {} : { pauseMs: options.pauseMs }),
  })

  function dropCompletion(): void {
    builder.completion = false
    toast('This server does not know how to wait for several people, so that setting is gone.')
    builder.edit('completion', (model) => {
      for (const step of model.steps) step.completion = ''
    })
  }

  const apply = (next: Definition): void => {
    builder.message = ''
    applying = true
    sync.edit(next)
    applying = false
  }

  const builder: Builder = {
    slug,
    actor,
    clock: options.clock,
    root: host,
    sync,
    model: readModel(sync.view()),
    title: summary?.title ?? wordsOf(slug),
    step: '',
    field: undefined,
    tab: 'step',
    sheet: false,
    palette: false,
    build: session === undefined ? true : canBuild(session.grants, slug),
    starters: startersOf(grants, slug),
    grants: new Map(),
    publishedVersion: summary?.publishedVersion,
    dry: {
      open: false,
      data: new Map(),
      version: 'draft',
      as: '',
      advance: '',
      result: undefined,
      error: undefined,
    },
    more: false,
    preview: undefined,
    answers: new Map(),
    following: undefined,
    directory: { users: [], groups: [], teams: [] },
    names: new Map(),
    members: new Map(),
    message: '',
    published: '',
    starterMessage: '',
    starterText: '',
    mode: 'offline',
    people: [],
    recent: new Map(),
    authors: new Map(),
    notice: '',
    unread: new Map(),
    completion: true,
    focus: undefined,
    identity: new Map(),
    edit: (place, mutate, typing = false) => {
      const before = sync.view()
      const next = applyEdit(before, mutate)
      if (next !== before) {
        history.record(before, next, place, Date.now())
        builder.following = undefined
        apply(next)
      }
      render(typing)
    },
    select: (step, field, tab) => {
      const other = step !== builder.step
      builder.following = undefined
      builder.dry.open = false
      builder.step = step
      builder.field = field
      if (other) builder.palette = false
      builder.tab = tab ?? (field === undefined ? 'step' : 'field')
      // On a phone the settings of a step open at a tap on its sheet; a field
      // is edited in place first, and its settings open with a button.
      if (tab === 'step' && !other && builder.preview === undefined) builder.sheet = true
      render()
      if (other) showSheet()
    },
    render: (mine) => render(mine),
    undo: () => reverse(history.undo(sync.view())),
    redo: () => reverse(history.redo(sync.view())),
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  }
  builder.step = builder.model.steps[0]?.key ?? ''
  ready = true

  /** Bring the sheet of the step into view in the row, without moving the page. */
  function showSheet(): void {
    const strip = host.querySelector<HTMLElement>('[data-strip]')
    const sheet = strip?.querySelector<HTMLElement>('.is-current')
    if (!strip || !sheet) return
    const left = sheet.offsetLeft - (strip.clientWidth - sheet.offsetWidth) / 2
    strip.scrollTo?.({ left, behavior: 'smooth' })
  }

  function reverse(step: ReturnType<typeof history.undo>): void {
    if (step === undefined) return
    apply(step.definition)
    if (step.kept.length > 0) {
      const names = [...new Set(step.kept.map((path) => placeName(builder, placeOfPath(path))))]
      builder.message = `Kept ${names.join(', ')} as it is: someone changed it after you.`
    }
    render()
  }

  function render(mine = false): void {
    if (closed) return
    if (rendering) {
      queueMicrotask(() => render(mine))
      return
    }
    rendering = true
    try {
      builder.model = readModel(sync.view())
      const { steps } = builder.model
      const at = steps.findIndex((step) => step.key === builder.step)
      // A step that another person removed or renamed gives its place to its neighbor.
      stepIndex = at === -1 ? Math.min(stepIndex, steps.length - 1) : at
      const step = steps[stepIndex] ?? steps[0]
      if (step === undefined) return
      builder.step = step.key
      if (builder.field !== undefined && fieldOf(step, builder.field) === undefined)
        builder.field = undefined
      const nodes = [
        renderBar(builder),
        ...renderLines(builder),
        renderStrip(builder),
        el(
          'section',
          { class: 'b-work', key: 'work', dataset: { stepIndex: String(stepIndex) } },
          builder.preview === undefined
            ? renderCanvas(builder, step, stepIndex)
            : renderPreview(builder, step, stepIndex),
          builder.dry.open
            ? renderDryRun(builder)
            : builder.preview === undefined
              ? renderPanel(builder, step, stepIndex)
              : renderPeopleOfSteps(builder)
        ),
        renderStarters(builder),
      ].filter((node) => node !== null)
      morphInto(host, nodes, mine)
    } finally {
      rendering = false
    }
    outline(builder)
    pointers?.place()
    const { focus } = builder
    if (focus !== undefined) {
      builder.focus = undefined
      const target = host.querySelector<HTMLElement>(`[data-field="${CSS.escape(focus)}"]`)
      target?.focus()
      target?.scrollIntoView?.({ block: 'nearest' })
    }
    tellWhere()
  }

  /** Tell the others where this person is: the control in focus, or what is selected (RT-2). */
  function tellWhere(): void {
    const active = document.activeElement
    const held = active instanceof HTMLElement && host.contains(active) ? active.dataset.field : ''
    const next = /^(step:|settings\/)/.test(held ?? '')
      ? held
      : placeOf(builder.step, builder.field)
    if (next === where) return
    where = next
    channel?.presence(next)
  }

  /** Mark what another person changed, with their name once the log gives it. */
  async function markRemote(paths: readonly string[]): Promise<void> {
    // What the server left out of my own write is not another person's change.
    const changed = paths.filter((path) => builder.completion || !path.endsWith('/completion'))
    const places = [...new Set(changed.map(placeOfPath))]
    if (places.length === 0) return
    const author = await authorOf()
    if (closed) return
    for (const place of places) {
      builder.recent.set(place, author)
      builder.authors.set(place, author)
    }
    const names = places.map((place) => placeName(builder, place))
    builder.notice = `${author} changed ${names
      .slice(0, 3)
      .map((name) => (name.startsWith('the ') ? name : `“${name}”`))
      .join(', ')}${names.length > 3 ? ' and more' : ''}.`
    render()
    setTimeout(() => {
      for (const place of places) builder.recent.delete(place)
      render()
    }, RECENT_MS)
  }

  async function authorOf(): Promise<string> {
    if (savedBy !== undefined && savedBy !== actor) return nameOf(builder, savedBy)
    const events = await readLog(undefined, 20, undefined, slug).catch(() => [])
    const last = events.findLast(
      (event) => event.type === 'config.definition.changed@1' && event.actor !== actor
    )
    if (last?.actor !== undefined) return nameOf(builder, last.actor)
    return builder.people.length === 1 ? (builder.people[0]?.displayName ?? '') : 'Someone else'
  }

  /** Read what a configuration event may have changed beside the draft. */
  const follow = async (type: string): Promise<void> => {
    if (type === 'config.grant.changed@1') {
      builder.starters = startersOf(await grantsOf(), slug)
    } else if (type !== 'config.definition.changed@1') {
      const entry = (await listFlows()).find((flow) => flow.slug === slug)
      if (entry === undefined) return
      builder.title = entry.title ?? builder.title
      builder.publishedVersion = entry.publishedVersion
    }
    render()
  }

  const onFocus = (): void => tellWhere()
  // A finished input shows the draft's own form of its value.
  const onBlur = (): void => queueMicrotask(() => render())
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || document.querySelector('dialog[open]') !== null) return
    if (onKey(builder, event)) event.preventDefault()
  }
  const copy = (event: ClipboardEvent): void => onCopy(builder, event)
  const paste = (event: ClipboardEvent): void => onPaste(builder, event)
  // A press outside the menu closes it.
  const onPress = (event: Event): void => {
    if (!builder.more) return
    if (event.target instanceof Element && event.target.closest('[data-more]') !== null) return
    builder.more = false
    render()
  }
  const onOnline = (): void => void sync.refresh().then(() => sync.flush())
  host.addEventListener('focusin', onFocus)
  host.addEventListener('focusout', onBlur)
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('copy', copy)
  document.addEventListener('paste', paste)
  document.addEventListener('pointerdown', onPress, true)
  window.addEventListener('online', onOnline)
  const onHide = (): void => void sync.flush()
  window.addEventListener('pagehide', onHide)

  const close = (): void => {
    if (closed) return
    sync.close()
    closed = true
    pointers?.close()
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('copy', copy)
    document.removeEventListener('paste', paste)
    document.removeEventListener('pointerdown', onPress, true)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('pagehide', onHide)
  }
  options.signal?.addEventListener('abort', close)

  render()
  channel = options.connect?.({
    onMode: (mode) => {
      const back = mode !== 'offline' && builder.mode === 'offline'
      builder.mode = mode
      render()
      if (back) onOnline()
      if (mode === 'live') {
        where = undefined
        tellWhere()
      }
    },
    onChanged: (change) => {
      if (!change.eventType.startsWith('config.')) return
      void sync.refresh()
      void follow(change.eventType).catch(() => undefined)
    },
    // Without a channel nobody tells this page of a save, so it looks (RT-1, ADR 0022).
    onPoll: () => void sync.refresh(),
    onPresence: (people) => {
      const others = new Map(
        people.filter((person) => person.id !== actor).map((person) => [person.id, person])
      )
      builder.people = [...others.values()]
      pointers?.keep(new Set(others.keys()))
      const { following } = builder
      const place = following === undefined ? undefined : others.get(following)?.where
      if (following !== undefined && !others.has(following)) builder.following = undefined
      if (place !== undefined && place !== followed) goTo(builder, place)
      else render()
      followed = place
    },
    onPointer: (pointer) => {
      if (pointer.person.id !== actor) pointers?.show(pointer)
    },
  })
  if (channel !== undefined) {
    builder.mode = channel.mode()
    pointers = followPointers(host, channel)
    where = undefined
    tellWhere()
  }
  void readDirectory(options.people).then(({ directory, names, members }) => {
    builder.directory = directory
    for (const [team, held] of members) builder.members.set(team, held)
    for (const [id, name] of names) builder.names.set(id, name)
    render()
  })

  return {
    dirty: sync.pending,
    refresh: async () => {
      const before = sync.server().definition
      await sync.refresh()
      return sync.server().definition !== before
    },
    close,
  }
}

function serverDraft(draft: {
  readonly version: number
  readonly draftHash?: string
  readonly definition?: Record<string, unknown>
}): ServerDraft {
  return {
    version: draft.version,
    definition: draft.definition ?? {},
    ...(draft.draftHash === undefined ? {} : { draftHash: draft.draftHash }),
  }
}

function hasCompletion(definition: Definition): boolean {
  return (
    Array.isArray(definition.steps) &&
    definition.steps.some((step) => isRecord(step) && step.completion !== undefined)
  )
}

type Named = { readonly id: string; readonly displayName?: string; readonly email?: string }

/** The people, groups and teams a target can name, as far as this person may read them (I8). */
async function readDirectory(people?: () => Promise<readonly Person[]>): Promise<{
  readonly directory: Directory
  readonly names: ReadonlyMap<string, string>
  readonly members: ReadonlyMap<string, readonly string[]>
}> {
  const [users, groups, teams] = await Promise.all([
    listUsers().catch(async (): Promise<readonly Named[]> => (await people?.()) ?? []),
    listGroups().catch(() => []),
    listTeams().catch(() => []),
  ])
  const names = new Map<string, string>()
  const named = (id: string, name: string | undefined): string => {
    const shown = name === undefined || name.trim() === '' ? id : name
    names.set(id, shown)
    return shown
  }
  return {
    directory: {
      users: users.map((user) => ({
        target: `user:${user.id}`,
        name: named(user.id, user.displayName ?? user.email),
      })),
      groups: groups.map((entry) => ({
        target: `group:${entry.id}`,
        name: named(`group:${entry.id}`, entry.name),
      })),
      teams: teams.map((team) => ({
        target: `team:${team.name}`,
        name: named(`team:${team.name}`, wordsOf(team.name)),
      })),
    },
    names,
    members: new Map(teams.map((team) => [`team:${team.name}`, team.members])),
  }
}

/** Keep the edits that are not on the server on this device, so a reload loses none (I15). */
function deviceStore(key: string): {
  readonly load: () => Held | undefined
  readonly save: (held: Held | undefined) => void
} {
  return {
    load: () => {
      try {
        const text = localStorage.getItem(key)
        return text === null ? undefined : (JSON.parse(text) as Held)
      } catch {
        return undefined
      }
    },
    save: (held) => {
      try {
        if (held === undefined) localStorage.removeItem(key)
        else localStorage.setItem(key, JSON.stringify(held))
      } catch {
        // Without storage the edits stay in this page only.
      }
    },
  }
}
