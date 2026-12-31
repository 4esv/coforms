// DF-3, DF-5, RT-2, S03, A1, A4, A9, I15: one open form of the builder, without
// a screen. It holds the shared draft (interface/app/builder/sync.ts), turns
// each act into an edit that is saved by itself, and knows who else is here.
// The server decides what is valid and who may change it.

import { fieldLabels, fieldOf, stepOf, wordsOf } from '../../../../app/builder/edits.js'
import { createHistory } from '../../../../app/builder/history.js'
import { type Conflict, changedPlaces, type Definition } from '../../../../app/builder/merge.js'
import {
  applyEdit,
  type BuilderModel,
  type BuilderStep,
  readModel,
} from '../../../../app/builder/model.js'
import {
  createSync,
  type Held,
  type SaveState,
  type ServerDraft,
} from '../../../../app/builder/sync.js'
import type {
  Mode,
  openRealtime,
  Pointer,
  Position,
  Present,
  Realtime,
} from '../../../../app/realtime.js'
import {
  type AttributedChange,
  type FlowSummary,
  type Grant,
  listFlows,
  listGroups,
  listTeams,
  listUsers,
  RequestRefused,
  readDraft,
  readFlowDiff,
  readLog,
  writeDraft,
} from '../../../../client/client.js'
import { problemOf, sentence } from '../../../lib/errors.js'
import { allProblems } from '../workflow/problems.js'
import { changedParts, partsOf, placeName, placeOf, placeOfPath, removedNames } from './places.js'

/** One thing that a step can go to, with the words that show it. */
export interface Choice {
  readonly target: string
  readonly name: string
}

/** Whom a step can go to, as far as this person may read the directory (I8). */
export interface Directory {
  readonly users: readonly Choice[]
  readonly groups: readonly Choice[]
  readonly teams: readonly Choice[]
}

/** What the grants of the session say about this form; the server decides again (DF-5, A9). */
export interface May {
  /** Labels, options and the subject. */
  readonly text: boolean
  /** Fields, steps and settings. */
  readonly build: boolean
  readonly publish: boolean
  /** Who has access. */
  readonly grant: boolean
}

export interface SaveInfo {
  readonly state: SaveState
  readonly words: string
  /** Why the server refused the last save; empty otherwise. */
  readonly reason: string
  /** When the server last confirmed the draft. */
  readonly at?: number
}

/** A short line for a toast: what just happened, and the way back when there is one. */
export interface Notice {
  readonly id: number
  readonly words: string
  readonly undo?: boolean
}

/** What another person just did at a place: "Label", or nothing for all of it. */
export interface Recent {
  readonly who: string
  readonly what: string
}

/** Everything that a render shows. A new object for each change. */
export interface BuilderView {
  readonly slug: string
  readonly title: string
  readonly publishedVersion?: number
  readonly draftVersion: number
  readonly definition: Definition
  readonly model: BuilderModel
  readonly step: BuilderStep
  readonly stepIndex: number
  readonly fields: readonly string[]
  readonly section?: string
  readonly changes?: readonly AttributedChange[]
  readonly may: May
  readonly save: SaveInfo
  readonly conflicts: readonly Conflict[]
  readonly people: readonly Present[]
  /** The person whose place this screen follows. */
  readonly following?: string
  /** What others changed a moment ago, by place. */
  readonly recent: ReadonlyMap<string, Recent>
  /** Who changed a place last, for the words of a conflict. */
  readonly authors: ReadonlyMap<string, string>
  readonly directory: Directory
  readonly members: ReadonlyMap<string, readonly string[]>
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly notice?: Notice
}

/** The old and the new key of a field, so the selection and the screen follow it. */
export type Renamed = readonly [from: string, to: string]

export interface BuilderActs {
  /**
   * Change the draft at one place. Keystrokes at one place are one entry of
   * undo. A change that gives a field another key answers the old and the new.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: most changes answer nothing
  readonly edit: (place: string, mutate: (model: BuilderModel) => void | Renamed) => void
  readonly select: (step: string, fields?: readonly string[]) => void
  readonly selectSection: (section: string | undefined) => void
  /** Say which control one is in; without a place, what is selected. */
  readonly at: (place?: string) => void
  readonly point: (position?: Position) => void
  readonly follow: (person: string | undefined) => void
  readonly undo: () => void
  readonly redo: () => void
  readonly resolve: (path: string, choice: 'mine' | 'theirs') => void
  /** Save now. True when the server holds everything and no conflict is open. */
  readonly flush: () => Promise<boolean>
  /** Read the version, the title and the changes again. */
  readonly reload: () => Promise<void>
  readonly say: (words: string, options?: { readonly undo?: boolean }) => void
  readonly nameOf: (principal: string) => string
  readonly targetWords: (target: string) => string
  /** One identity for a field on the screen, also after its key changed. */
  readonly identityOf: (key: string) => string
}

export type Builder = BuilderView & BuilderActs

export interface BuilderStore {
  readonly get: () => Builder
  readonly subscribe: (listener: () => void) => () => void
  readonly onPointer: (listener: (pointer: Pointer) => void) => () => void
  readonly close: () => void
}

export interface StoreOptions {
  readonly slug: string
  readonly me: string
  readonly may: May
  /** People that the session may name when the directory is closed to it. */
  readonly people: readonly { readonly id: string; readonly displayName: string }[]
  readonly onMode?: (mode: Mode | 'none') => void
  /** The realtime channel (RT-1); a test gives none. */
  readonly connect?: typeof openRealtime
  readonly pauseMs?: number
}

/** How long a change by another person stays marked. */
const RECENT_MS = 6000

const serverDraft = (draft: {
  readonly version: number
  readonly draftHash?: string
  readonly definition?: Record<string, unknown>
}): ServerDraft => ({
  version: draft.version,
  definition: draft.definition ?? {},
  ...(draft.draftHash === undefined ? {} : { draftHash: draft.draftHash }),
})

/** Read a form and open it. Throws what the read threw: the page shows why. */
export async function openBuilder(options: StoreOptions): Promise<BuilderStore> {
  const { slug, me } = options
  const [draft, flows] = await Promise.all([readDraft(slug), listFlows()])
  let summary: FlowSummary | undefined = flows.find((flow) => flow.slug === slug)

  const listeners = new Set<() => void>()
  const pointerListeners = new Set<(pointer: Pointer) => void>()
  const history = createHistory()
  const recent = new Map<string, Recent>()
  const authors = new Map<string, string>()
  const names = new Map<string, string>(options.people.map((p) => [p.id, p.displayName]))
  const identity = new Map<string, string>()
  let directory: Directory = {
    users: options.people.map((p) => ({ target: `user:${p.id}`, name: p.displayName })),
    groups: [],
    teams: [],
  }
  let members: ReadonlyMap<string, readonly string[]> = new Map()
  let people: readonly Present[] = []
  let following: string | undefined
  let changes: readonly AttributedChange[] | undefined
  let notice: Notice | undefined
  let noticeId = 0
  let step = ''
  let stepIndex = 0
  let fields: readonly string[] = []
  let section: string | undefined
  let where: string | undefined
  let finer: string | undefined
  let savedAt: number | undefined
  let closed = false
  let ready = false
  let channel: Realtime | undefined
  let mode: Mode = 'offline'
  let changesTimer: ReturnType<typeof setTimeout> | undefined
  let saving = false
  // The person whose save the draft is, until the log has it (ADR 0022).
  let savedBy: string | undefined
  let known: readonly string[] = []

  const sync = createSync(serverDraft(draft), {
    read: async () => {
      const read = await readDraft(slug)
      savedBy = read.savedBy
      return serverDraft(read)
    },
    write: async (input) => {
      const answer = serverDraft(await writeDraft(input, slug))
      // What another person had saved went on the log before this save.
      savedBy = undefined
      savedAt = Date.now()
      return answer
    },
    onState: () => {
      const waiting = sync.pending()
      if (saving && !waiting) readChangesSoon()
      saving = waiting
      if (ready) publish()
    },
    onRemote: (paths) => {
      if (ready) void markRemote(paths, removedNames(before, view.model, paths), freshErrors())
    },
    store: deviceStore(`coforms.builder.${me}.${slug}`),
    ...(options.pauseMs === undefined ? {} : { pauseMs: options.pauseMs }),
  })

  const nameOf = (principal: string): string => {
    const bare = principal.replace(/^user:/, '')
    if (bare === me) return 'You'
    return (
      names.get(bare) ??
      people.find((person) => person.id === bare)?.displayName ??
      (/^(group|team):/.test(bare) ? wordsOf(bare.replace(/^(group|team):/, '')) : 'Unknown person')
    )
  }
  const targetWords = (target: string): string => {
    if (target === 'starter') return 'Requester'
    if (target.startsWith('field:')) {
      const key = target.slice('field:'.length)
      return `Person in “${fieldLabels(view.model).get(key) ?? wordsOf(key)}”`
    }
    if (target.startsWith('manager-of:')) {
      const who = target.slice('manager-of:'.length)
      return who === 'starter' ? 'Requester’s manager' : `Manager of ${nameOf(who)}`
    }
    return nameOf(target)
  }

  const saveInfo = (): SaveInfo => {
    const state = sync.state()
    const open = sync.conflicts().length
    const waiting = sync.pending()
    // An edit may touch several settings of one field; people count the fields.
    // The lists of what a step shows follow its fields, so they are no change of their own.
    const paths = changedPlaces(sync.server().definition, sync.view())
      .filter((path) => !/\/(?:visible|editable)$/.test(path))
      .map(placeOfPath)
    const amount = Math.max(1, new Set(paths).size)
    const words = {
      saved: 'All changes saved',
      saving: 'Saving',
      offline: waiting
        ? `Offline. ${amount} ${amount === 1 ? 'change is' : 'changes are'} not saved on the server`
        : 'Offline. All your changes are saved',
      conflict: open === 1 ? '1 conflict' : `${open} conflicts`,
      refused: waiting ? 'Not saved' : 'No access',
    }[state]
    return {
      state,
      words,
      reason: state === 'refused' ? refusalWords(waiting) : '',
      ...(savedAt === undefined ? {} : { at: savedAt }),
    }
  }

  /** Why the server refused, in words of the form where the form shows the reason. */
  function refusalWords(waiting: boolean): string {
    if (sync.barred()) {
      return waiting
        ? 'Not saved: you no longer have the access that this change needs. It is kept on this device.'
        : 'You no longer have access to this form.'
    }
    const lost = errorsOf().find((words) => words.endsWith('leads to a step that is not there'))
    const { message } = problemOf(new RequestRefused(422, sync.reason(), []))
    const plain = message.replace(/^The (?:definition|merged draft) is not valid: /, '')
    return `Not saved: ${lost ?? sentence(plain.replace(/^flow definition: /, ''))}`
  }

  /** What makes the form as it is now one that nobody can use, in words. */
  function errorsOf(): readonly string[] {
    const people = { membersOf: (target: string) => members.get(target), words: targetWords }
    return allProblems(readModel(sync.view()), people)
      .filter((entry) => entry.level === 'error')
      .map((entry) => entry.words)
  }

  /** The errors that came with the last change of somebody else, or with an undo. */
  function freshErrors(): string[] {
    const before = known
    known = errorsOf()
    return known.filter((words) => !before.includes(words))
  }

  const acts: BuilderActs = {
    edit: (place, mutate) => {
      const before = sync.view()
      let told: Renamed | undefined
      const next = applyEdit(before, (model) => {
        told = mutate(model) ?? undefined
      })
      if (next === before) return
      if (told !== undefined && told[0] !== told[1]) {
        const [from, to] = told
        identity.set(to, identity.get(from) ?? from)
        fields = fields.map((key) => (key === from ? to : key))
      }
      history.record(before, next, place, Date.now())
      following = undefined
      sync.edit(next)
      known = errorsOf()
    },
    select: (nextStep, nextFields = []) => {
      following = undefined
      choose(nextStep, nextFields)
    },
    selectSection: (next) => {
      following = undefined
      section = next
      if (next !== undefined) fields = []
      publish()
    },
    at: (place) => {
      finer = place
      tellWhere()
    },
    point: (position) => channel?.pointer(position),
    follow: (person) => {
      following = person
      const place = people.find((entry) => entry.id === person)?.where
      if (place === undefined) publish()
      else goTo(place)
    },
    undo: () => reverse(history.undo(sync.view())),
    redo: () => reverse(history.redo(sync.view())),
    resolve: (path, choice) => sync.resolve(path, choice),
    flush: async () => {
      await sync.flush()
      return sync.state() === 'saved'
    },
    reload: async () => {
      summary = (await listFlows()).find((flow) => flow.slug === slug) ?? summary
      await readChanges()
      publish()
    },
    say: (words, extra = {}) => {
      noticeId += 1
      notice = { id: noticeId, words, ...(extra.undo === true ? { undo: true } : {}) }
      publish()
    },
    nameOf,
    targetWords,
    identityOf: (key) => identity.get(key) ?? key,
  }

  let read: { readonly definition: Definition; readonly model: BuilderModel } = {
    definition: sync.view(),
    model: readModel(sync.view()),
  }
  // The form as it was before the last change of it, for the names of what is gone.
  let before = read.model
  let view: Builder = render()
  known = errorsOf()
  ready = true

  function render(): Builder {
    const definition = sync.view()
    if (read.definition !== definition) {
      before = read.model
      read = { definition, model: readModel(definition) }
    }
    const { model } = read
    const at = model.steps.findIndex((entry) => entry.key === step)
    // A step that another person removed or renamed gives its place to its neighbour.
    stepIndex = at === -1 ? Math.max(0, Math.min(stepIndex, model.steps.length - 1)) : at
    const held = model.steps[stepIndex] as BuilderStep
    step = held.key
    const kept = fields.filter((key) => fieldOf(held, key) !== undefined)
    if (kept.length !== fields.length) fields = kept
    if (section !== undefined && !held.sections.some((entry) => entry.key === section))
      section = undefined
    return {
      ...acts,
      slug,
      title: summary?.title ?? wordsOf(slug),
      ...(summary?.publishedVersion === undefined
        ? {}
        : { publishedVersion: summary.publishedVersion }),
      draftVersion: summary?.draftVersion ?? sync.server().version,
      definition,
      model,
      step: held,
      stepIndex,
      fields,
      ...(section === undefined ? {} : { section }),
      ...(changes === undefined ? {} : { changes }),
      may: options.may,
      save: saveInfo(),
      conflicts: sync.conflicts(),
      people,
      ...(following === undefined ? {} : { following }),
      recent: new Map(recent),
      authors: new Map(authors),
      directory,
      members,
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
      ...(notice === undefined ? {} : { notice }),
    }
  }

  function publish(): void {
    if (closed) return
    view = render()
    tellWhere()
    for (const listener of [...listeners]) listener()
  }

  function choose(nextStep: string, nextFields: readonly string[]): void {
    step = nextStep
    fields = nextFields
    section = undefined
    finer = undefined
    publish()
  }

  function goTo(place: string): void {
    const parts = partsOf(place)
    if (parts.step === undefined || stepOf(view.model, parts.step) === undefined) publish()
    else choose(parts.step, parts.field === undefined ? [] : [parts.field])
  }

  function reverse(entry: ReturnType<typeof history.undo>): void {
    if (entry === undefined) return
    following = undefined
    sync.edit(entry.definition)
    const kept = [...new Set(entry.kept.map((path) => placeName(view.model, placeOfPath(path))))]
    const words = freshErrors()
    if (kept.length > 0)
      words.unshift(`${kept.join(', ')} stays as it is: someone changed it after you`)
    if (words.length > 0) acts.say(words.join('. '))
  }

  /** Tell the others where this person is (RT-2). */
  function tellWhere(): void {
    const next = finer ?? placeOf(step, fields.at(-1))
    if (next === where) return
    where = next
    channel?.presence(next)
  }

  function readChangesSoon(): void {
    clearTimeout(changesTimer)
    changesTimer = setTimeout(() => void readChanges().then(publish), 400)
  }

  async function readChanges(): Promise<void> {
    const published = summary?.publishedVersion
    if (published === undefined) return
    const diff = await readFlowDiff(slug, String(published), 'draft').catch(() => undefined)
    if (diff !== undefined) changes = diff.changes
  }

  /** Mark what another person changed, with their name once the log gives it (S03). */
  async function markRemote(
    paths: readonly string[],
    removed: readonly string[],
    errors: readonly string[]
  ): Promise<void> {
    const places = [...new Set(paths.map(placeOfPath))]
    if (places.length === 0) return
    readChangesSoon()
    const author = await authorOf()
    if (closed) return
    // What fades is this change; a later one at the same place has its own time.
    const news = new Map(
      places.map((place) => [
        place,
        {
          who: author,
          what: changedParts(paths.filter((path) => placeOfPath(path) === place)),
        },
      ])
    )
    for (const [place, entry] of news) {
      recent.delete(place)
      recent.set(place, entry)
      authors.set(place, author)
    }
    // Two edits that fit side by side can still make one form that nobody can use.
    if (removed.length > 0)
      acts.say([`${author} removed ${removed.join(', ')}`, ...errors].join('. '))
    else if (errors.length > 0) acts.say(`After a change by ${author}: ${errors.join('. ')}`)
    else publish()
    setTimeout(() => {
      for (const [place, entry] of news) if (recent.get(place) === entry) recent.delete(place)
      publish()
    }, RECENT_MS)
  }

  async function authorOf(): Promise<string> {
    if (savedBy !== undefined && nameOf(savedBy) !== 'You') return nameOf(savedBy)
    const events = await readLog(undefined, 20, undefined, slug).catch(() => [])
    const last = events.findLast(
      (event) => event.type === 'config.definition.changed@1' && event.actor !== me
    )
    if (last?.actor !== undefined && nameOf(last.actor) !== 'Unknown person')
      return nameOf(last.actor)
    return people.length === 1 ? (people[0]?.displayName ?? '') : 'Someone else'
  }

  const onOnline = (): void => void sync.refresh().then(() => sync.flush())
  const onHide = (): void => void sync.flush()
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
    window.addEventListener('pagehide', onHide)
  }

  channel = options.connect?.({
    scope: { flow: slug },
    seq: 0,
    onMode: (next) => {
      const back = next !== 'offline' && mode === 'offline'
      mode = next
      options.onMode?.(next)
      if (back) onOnline()
      if (next === 'live') {
        where = undefined
        tellWhere()
      }
    },
    onChanged: (change) => {
      if (!change.eventType.startsWith('config.')) return
      void sync.refresh()
      // What was refused may be allowed again.
      if (change.eventType === 'config.grant.changed@1' && sync.barred()) void sync.flush()
      if (change.eventType !== 'config.definition.changed@1') void acts.reload().catch(() => {})
    },
    onPresence: (present) => {
      const others = new Map(present.filter((p) => p.id !== me).map((p) => [p.id, p]))
      const before = people.find((person) => person.id === following)?.where
      people = [...others.values()]
      if (following !== undefined && !others.has(following)) following = undefined
      const place = others.get(following ?? '')?.where
      if (place !== undefined && place !== before) goTo(place)
      else publish()
    },
    onPointer: (pointer) => {
      if (pointer.person.id === me) return
      for (const listener of [...pointerListeners]) listener(pointer)
    },
    onReload: () => window.location.reload(),
  })

  void readChanges().then(publish)
  void readDirectory(directory.users).then((found) => {
    directory = found.directory
    members = found.members
    for (const [id, name] of found.names) names.set(id, name)
    publish()
  })

  return {
    get: () => view,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onPointer: (listener) => {
      pointerListeners.add(listener)
      return () => pointerListeners.delete(listener)
    },
    close: () => {
      if (closed) return
      sync.close()
      closed = true
      clearTimeout(changesTimer)
      channel?.close()
      options.onMode?.('none')
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline)
        window.removeEventListener('pagehide', onHide)
      }
    },
  }
}

/** The people, groups and teams that a target can name, as far as this person may read them (I8). */
async function readDirectory(known: readonly Choice[]): Promise<{
  readonly directory: Directory
  readonly names: ReadonlyMap<string, string>
  readonly members: ReadonlyMap<string, readonly string[]>
}> {
  const [users, groups, teams] = await Promise.all([
    listUsers()
      .then((list) =>
        list.map((user) => ({
          target: `user:${user.id}`,
          name: user.displayName ?? user.email ?? 'Unknown person',
        }))
      )
      .catch(() => known),
    listGroups()
      .then((list) => list.map((entry) => ({ target: `group:${entry.id}`, name: entry.name })))
      .catch(() => []),
    listTeams().catch(() => []),
  ])
  const directory: Directory = {
    users,
    groups,
    teams: teams.map((team) => ({ target: `team:${team.name}`, name: wordsOf(team.name) })),
  }
  return {
    directory,
    names: new Map([
      ...users.map((user) => [user.target.slice('user:'.length), user.name] as const),
      ...[...directory.groups, ...directory.teams].map((e) => [e.target, e.name] as const),
    ]),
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

/** Whether the grants hold a scope on this form (DF-5). */
export function mayOf(grants: readonly Grant[], slug: string): May {
  const covering = new Set(['org', '*', 'flow:*', `flow:${slug}`])
  const holds = (scope: string): boolean =>
    grants.some((grant) => covering.has(grant.resource) && grant.scopes.includes(scope))
  const build = holds('flow.build')
  const text = build || holds('flow.edit')
  return { text, build, publish: text, grant: holds('flow.grant') || holds('org.grants') }
}
