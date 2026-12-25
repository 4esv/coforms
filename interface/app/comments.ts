// VT-8, A4, A5, I8, ADR 0019: the conversation on a submission. A panel beside
// the sheets, a way in from each answer, and the picker of people after an @.
//
// The server decides who reads what and whom a comment may name (A9); the
// panel shows what it answered. A comment that is not on the server yet stays
// in the box with the reason, never in the list (A4, I16).

import {
  appendOperation,
  type Conversation,
  type InstanceComment,
  type InstanceReader,
  type InstanceView,
  listInstanceReaders,
  markCommentsSeen,
  readComments,
} from '../client/client.js'
import { humanize, nameOf, reasonOf } from './format.js'
import type { Present, Realtime } from './realtime.js'
import type { PageContext } from './shell.js'
import { avatar, button, type Child, h, icon, relativeTime } from './ui.js'

const COMMENT_ADDED = 'comment.added@1'
const COMMENT_CORRECTED = 'comment.corrected@1'

/** What a person's presence says while they write to everyone (RT-2). */
const WRITING = 'writing a comment'

/** How long after the last key a person is still writing. */
const WRITING_MS = 6000

/** How many people the picker shows at once. */
const PICKED = 6

type About = NonNullable<InstanceComment['about']>

/** One thread: the first comment and its answers. */
export interface Thread {
  readonly first: InstanceComment
  readonly answers: readonly InstanceComment[]
}

/** The comments as threads, in the order they began. */
export function threadsOf(comments: readonly InstanceComment[]): readonly Thread[] {
  return comments
    .filter((comment) => comment.replyTo === undefined)
    .map((first) => ({
      first,
      answers: comments.filter((comment) => comment.replyTo === first.id),
    }))
}

/** The name being typed after an @ at the caret, or undefined when there is none. */
export function mentionAt(
  text: string,
  caret: number
): { readonly from: number; readonly query: string } | undefined {
  const found = /(?:^|[\s(])@([^\s@]*(?: [^\s@]*)?)$/u.exec(text.slice(0, caret))
  if (found === null) return undefined
  const query = found[1] ?? ''
  return { from: caret - query.length - 1, query }
}

/** The people whose name has a word that begins with each word typed. */
export function peopleMatching(
  people: readonly InstanceReader[],
  query: string
): readonly InstanceReader[] {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean)
  return people.filter((person) => {
    const words = person.displayName.toLowerCase().split(/\s+/)
    return typed.every((part) => words.some((word) => word.startsWith(part)))
  })
}

/** The people a text names, by their whole name. */
export function namedIn(
  text: string,
  people: readonly InstanceReader[]
): readonly InstanceReader[] {
  return people.filter((person) => text.includes(`@${person.displayName}`))
}

/** The ids of the comments that are new: the last `unseen` ones of other people. */
export function newOnes(
  comments: readonly InstanceComment[],
  actor: string,
  unseen: number
): ReadonlySet<string> {
  const others = comments.filter((comment) => comment.actor !== actor)
  return new Set(others.slice(others.length - unseen).map((comment) => comment.id))
}

/** "2 new comments", for a row of a list; nothing when there are none. A narrow column shows the number. */
export function newCommentsChip(count: number | undefined, short = false): HTMLElement | null {
  if (count === undefined || count === 0) return null
  const words = `${count} new comment${count === 1 ? '' : 's'}`
  return h(
    'span',
    { class: 'new-comments', title: words, dataset: { newComments: String(count) } },
    bubble(),
    short ? [String(count), h('span', { class: 'sr-only' }, ' new comments')] : words
  )
}

/** A speech bubble in the style of the icon set. */
function bubble(): SVGSVGElement {
  const svg = icon('edit')
  svg.querySelector('path')?.setAttribute('d', 'M3 4h14v9.5H9.5L6 17v-3.5H3z')
  return svg
}

/** The conversation of one submission page; it outlives the paints of the page. */
export interface Talk {
  /** `ctx.watch` for the page, so a new comment shows at once and not after the next paint. */
  readonly watch: PageContext['watch']
  /** Put the panel and the ways in into a page that was just painted. */
  readonly place: (view: InstanceView, names: Readonly<Record<string, string>>) => void
}

/** What somebody wrote and has not sent, by submission. It lives as long as the tab. */
const unsent = new Map<string, string>()

export function talkOn(ctx: PageContext, id: string): Talk {
  const { actor, host } = ctx
  let talk: Conversation | undefined
  let failed: string | undefined
  let names: Readonly<Record<string, string>> = {}
  let view: InstanceView | undefined
  let readers: Promise<readonly InstanceReader[]> | undefined
  let people: readonly InstanceReader[] = []
  let fresh: ReadonlySet<string> = new Set()
  let about: About | undefined
  let answering: InstanceComment | undefined
  let correcting: InstanceComment | undefined
  let channel: Realtime | undefined
  let where: string | undefined
  let quiet: ReturnType<typeof setTimeout> | undefined

  const nameOfPerson = (person: string): string =>
    talk?.names[person] ??
    names[person] ??
    people.find((each) => each.id === person)?.displayName ??
    nameOf(person)

  /** The reason of a refusal with names in place of the ids. */
  const said = (error: unknown): string =>
    people.reduce((text, person) => text.replaceAll(person.id, person.displayName), reasonOf(error))

  // ---- The parts of the panel. They are made once: typing survives a paint.

  const count = h('span', { class: 'talk-count', dataset: { commentCount: '' } })
  const list = h('ol', { class: 'talk-threads', dataset: { comments: '' } })
  const writing = h('p', { class: 'talk-writing', role: 'status', dataset: { writing: '' } })
  const context = h('p', { class: 'talk-context', hidden: true })
  const text = h('textarea', {
    id: 'comment-text',
    rows: 1,
    maxLength: 4000,
    placeholder: 'Write a comment, @ names a person',
    value: unsent.get(id) ?? '',
    dataset: { commentText: '' },
    aria: { label: 'Write a comment', autocomplete: 'list', controls: 'comment-people' },
  })
  const picker = h('ul', {
    id: 'comment-people',
    class: 'talk-people',
    role: 'listbox',
    hidden: true,
    aria: { label: 'People who may read this' },
    dataset: { mentionPicker: '' },
  })
  const audience = h(
    'select',
    { id: 'comment-audience', dataset: { commentAudience: '' }, onChange: () => tellAudience() },
    h('option', { value: 'everyone' }, 'Everyone on this'),
    h('option', { value: 'deciders' }, 'Only the people who decide')
  )
  const audienceRow = h(
    'label',
    { class: 'talk-audience', hidden: true, attributes: { for: 'comment-audience' } },
    h('span', null, 'Who reads it'),
    audience
  )
  const hint = h('p', { class: 'talk-hint', hidden: true })
  const error = h('p', {
    class: 'error',
    role: 'alert',
    hidden: true,
    dataset: { commentError: '' },
  })
  const send = button({ label: 'Comment', kind: 'primary', onClick: () => void post() })
  send.dataset.commentSend = ''
  const composer = h(
    'div',
    { class: 'talk-composer', dataset: { composer: '' } },
    context,
    h('div', { class: 'talk-box' }, text, picker),
    h('div', { class: 'talk-tools' }, audienceRow, send),
    hint,
    error
  )
  const panel = h(
    'section',
    {
      class: 'talk',
      id: 'conversation',
      aria: { labelledby: 'conversation-title' },
      dataset: { conversation: '' },
    },
    h('h2', { id: 'conversation-title' }, 'Conversation', ' ', count),
    list,
    writing,
    composer
  )

  // ---- Reading

  const load = async (): Promise<void> => {
    try {
      const next = await readComments(id)
      if (ctx.signal.aborted) return
      const known = new Set(talk?.comments.map((comment) => comment.id))
      const added = [...newOnes(next.comments, actor, next.unseen)]
      // A mark stays while the reader looks at the page, also after it is read.
      fresh = new Set([
        ...fresh,
        ...added.filter((comment) => !known.has(comment) || talk === undefined),
      ])
      talk = next
      failed = undefined
    } catch (reason: unknown) {
      if (ctx.signal.aborted) return
      failed = reasonOf(reason)
    }
    show()
  }

  const readPeople = (): Promise<readonly InstanceReader[]> => {
    readers ??= listInstanceReaders(id)
      .then((all) => {
        people = all
        return all
      })
      .catch(() => {
        readers = undefined
        return []
      })
    return readers
  }

  /** Move the reader's mark once the newest comment is on the screen (A4). */
  const look =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
          const last = talk?.comments.at(-1)
          if (talk === undefined || talk.unseen === 0 || last === undefined) return
          if (document.hidden || !entries.some((entry) => entry.isIntersecting)) return
          talk = { ...talk, unseen: 0 }
          void markCommentsSeen({ seq: last.seq }, id).catch(() => undefined)
        })
  ctx.signal.addEventListener('abort', () => {
    look?.disconnect()
    clearTimeout(quiet)
  })

  // ---- Showing

  const show = (): void => {
    if (view === undefined) return
    const comments = talk?.comments ?? []
    count.textContent = comments.length === 0 ? '' : String(comments.length)
    count.setAttribute('aria-label', `${comments.length} comments`)
    const now = ctx.now()
    if (failed !== undefined && talk === undefined) {
      list.replaceChildren(
        h(
          'li',
          { class: 'talk-empty' },
          `The conversation cannot be read: ${failed} `,
          button({ label: 'Read it again', kind: 'quiet', onClick: () => void load() })
        )
      )
    } else if (talk === undefined) {
      list.replaceChildren(h('li', { class: 'talk-empty' }, 'Reading the conversation'))
    } else if (comments.length === 0) {
      list.replaceChildren(
        h(
          'li',
          { class: 'talk-empty', dataset: { commentsEmpty: '' } },
          'Nobody has said anything yet.'
        )
      )
    } else {
      list.replaceChildren(
        ...threadsOf(comments).map(({ first, answers }) =>
          h(
            'li',
            {
              class: first.audience === 'deciders' ? 'thread thread-private' : 'thread',
              dataset: { thread: first.id },
            },
            first.audience === 'deciders'
              ? h(
                  'p',
                  { class: 'thread-private-label' },
                  icon('lock'),
                  'Only the people who decide'
                )
              : null,
            entry(first, now),
            answers.map((answer) => entry(answer, now)),
            h(
              'button',
              {
                type: 'button',
                class: 'talk-action thread-reply',
                dataset: { reply: first.id },
                onClick: () => reply(first),
              },
              'Reply'
            )
          )
        )
      )
    }
    audienceRow.hidden = talk?.restrict !== true
    panel.dataset.unseen = String(talk?.unseen ?? 0)
    tellContext()
    waysIn()
    look?.disconnect()
    const last = list.lastElementChild
    if (last !== null) look?.observe(last)
  }

  const entry = (comment: InstanceComment, now: number): HTMLElement => {
    const name = nameOfPerson(comment.actor)
    const at = new Date(comment.at).toISOString()
    const mine = comment.correctUntil !== undefined && comment.correctUntil > now
    return h(
      'article',
      {
        class: 'comment',
        id: `comment-${comment.id}`,
        dataset: {
          comment: comment.id,
          audience: comment.audience,
          fresh: fresh.has(comment.id) ? '' : undefined,
        },
      },
      avatar({ id: comment.actor, displayName: name }),
      h(
        'div',
        { class: 'comment-body' },
        h(
          'p',
          { class: 'comment-head' },
          h('strong', null, name),
          comment.agent === undefined ? null : h('span', null, `through ${comment.agent.name}`),
          h(
            'time',
            { dateTime: at, title: new Date(comment.at).toLocaleString() },
            relativeTime(comment.at, now)
          ),
          fresh.has(comment.id) ? h('span', { class: 'comment-new' }, 'New') : null
        ),
        comment.about === undefined
          ? null
          : h(
              'button',
              {
                type: 'button',
                class: 'talk-action comment-about',
                dataset: { commentAbout: comment.about.field ?? comment.about.step ?? '' },
                onClick: () => goTo(comment.about as About),
              },
              `About ${placeName(comment.about)}`
            ),
        h('p', { class: 'comment-text' }, words(comment)),
        comment.original === undefined
          ? null
          : h(
              'details',
              { class: 'comment-original' },
              h('summary', null, 'Corrected'),
              h('p', null, `First: ${comment.original}`)
            ),
        mine
          ? h(
              'button',
              {
                type: 'button',
                class: 'talk-action',
                dataset: { correct: comment.id },
                onClick: () => correct(comment),
              },
              'Correct'
            )
          : null
      )
    )
  }

  /** The text of a comment with the people it names set apart. */
  const words = (comment: InstanceComment): Child[] => {
    const marks = comment.mentions.map((person) => `@${nameOfPerson(person)}`)
    if (marks.length === 0) return [comment.text]
    const pattern = new RegExp(
      `(${marks.map((mark) => mark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`
    )
    return comment.text
      .split(pattern)
      .map((part) => (marks.includes(part) ? h('span', { class: 'mention' }, part) : part))
  }

  // ---- The answers of the sheets: what was said about each, and a way in

  const placeName = (place: About): string => {
    if (place.step !== undefined) return `the ${humanize(place.step).toLowerCase()} step`
    const label = rowOf(place)?.querySelector('dt, label')?.firstChild?.textContent?.trim()
    return label === undefined || label === '' ? humanize(place.field ?? '') : label
  }

  const rowOf = (place: About): HTMLElement | null =>
    host.querySelector<HTMLElement>(
      place.field === undefined
        ? `[data-tracker-step="${CSS.escape(place.step ?? '')}"]`
        : `[data-field-row="${CSS.escape(place.field)}"]`
    )

  const goTo = (place: About): void => {
    const row = rowOf(place)
    if (row === null) return
    for (let each = row.parentElement; each !== null; each = each.parentElement) {
      if (each instanceof HTMLDetailsElement) each.open = true
    }
    row.scrollIntoView({ block: 'center', behavior: 'smooth' })
    row.classList.add('talk-target')
    setTimeout(() => row.classList.remove('talk-target'), 1600)
  }

  const waysIn = (): void => {
    for (const each of host.querySelectorAll('[data-talk-here]')) each.remove()
    const comments = talk?.comments ?? []
    for (const row of host.querySelectorAll<HTMLElement>('[data-tracker] [data-field-row]')) {
      const field = row.dataset.fieldRow ?? ''
      const label = placeName({ field })
      const own = comments.filter((comment) => comment.about?.field === field)
      // An answer has a way in; a control that waits for one only shows what was said.
      const answer = row.closest('.answers') !== null
      if (!answer && own.length === 0) continue
      row.classList.add('has-talk')
      row.append(
        h(
          'span',
          { class: 'talk-here', dataset: { talkHere: field } },
          answer
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'talk-start',
                  title: 'Comment on this answer',
                  aria: { label: `Comment on ${label}` },
                  dataset: { commentOn: field },
                  onClick: () => start({ field }),
                },
                bubble()
              )
            : null,
          excerpts(own)
        )
      )
    }
    for (const step of host.querySelectorAll<HTMLElement>('[data-tracker-step]')) {
      const key = step.dataset.trackerStep ?? ''
      const own = comments.filter((comment) => comment.about?.step === key)
      if (own.length === 0) continue
      const body = step.querySelector('.sheet-body')
      ;(body?.querySelector(':scope > summary') ?? body)?.append(
        h('div', { class: 'talk-here', dataset: { talkHere: key } }, excerpts(own))
      )
    }
  }

  /** What was said about one place, a line each, as a way to its thread. */
  const excerpts = (comments: readonly InstanceComment[]): Child =>
    comments.map((comment) => {
      const answers = (talk?.comments ?? []).filter((each) => each.replyTo === comment.id).length
      return h(
        'button',
        {
          type: 'button',
          class: 'talk-action talk-excerpt',
          dataset: { excerpt: comment.id },
          onClick: () => {
            const target = document.getElementById(`comment-${comment.id}`)
            target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            target?.classList.add('talk-target')
            setTimeout(() => target?.classList.remove('talk-target'), 1600)
          },
        },
        comment.audience === 'deciders' ? icon('lock') : null,
        h('strong', null, `${nameOfPerson(comment.actor)}: `),
        comment.text.length > 90 ? `${comment.text.slice(0, 88).trimEnd()}...` : comment.text,
        answers === 0
          ? null
          : h('span', { class: 'muted' }, ` ${answers} answer${answers === 1 ? '' : 's'}`)
      )
    })

  // ---- Writing

  /** What the box is for now: an answer, a correction, one answer of the form, or nothing special. */
  const tellContext = (): void => {
    const what =
      correcting !== undefined
        ? 'Correcting your comment. The first text stays readable.'
        : answering !== undefined
          ? `Answering ${nameOfPerson(answering.actor)}`
          : about !== undefined
            ? `About ${placeName(about)}`
            : undefined
    context.hidden = what === undefined
    context.replaceChildren(
      ...(what === undefined
        ? []
        : [
            h('span', null, what),
            h(
              'button',
              {
                type: 'button',
                class: 'talk-action',
                dataset: { commentReset: '' },
                onClick: () => {
                  if (correcting !== undefined) text.value = ''
                  reset()
                  text.focus()
                },
              },
              'Cancel'
            ),
          ])
    )
    const label = send.querySelector('span') ?? send
    label.textContent =
      correcting !== undefined ? 'Correct' : answering !== undefined ? 'Reply' : 'Comment'
    tellAudience()
  }

  const restricted = (): boolean =>
    (correcting ?? answering)?.audience === 'deciders' ||
    (talk?.restrict === true && correcting === undefined && audience.value === 'deciders')

  const tellAudience = (): void => {
    const fixed = correcting !== undefined || answering?.audience === 'deciders'
    audience.disabled = fixed
    if (answering?.audience === 'deciders') audience.value = 'deciders'
    const kept = restricted()
    composer.classList.toggle('talk-restricted', kept)
    const starter = talk === undefined ? '' : nameOfPerson(talk.starter)
    const back = view?.status.state === 'draft'
    hint.hidden = !kept && !back
    hint.textContent = kept
      ? `${starter} does not see this.`
      : back
        ? 'The form is back with you, so nobody else reads this until you send it again.'
        : ''
    if (kept) announce(false)
  }

  const reset = (): void => {
    about = undefined
    answering = undefined
    correcting = undefined
    error.hidden = true
    audience.value = 'everyone'
    tellContext()
  }

  const open = (): void => {
    composer.scrollIntoView({ block: 'center' })
    text.focus({ preventScroll: true })
    grow()
  }

  const start = (place: About): void => {
    reset()
    about = place
    tellContext()
    open()
  }

  const reply = (first: InstanceComment): void => {
    reset()
    answering = first
    tellContext()
    // The box follows the thread it answers.
    list
      .querySelector(`[data-thread="${CSS.escape(first.id)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
    open()
  }

  const correct = (comment: InstanceComment): void => {
    reset()
    correcting = comment
    text.value = comment.text
    tellContext()
    open()
  }

  const grow = (): void => {
    text.style.height = 'auto'
    text.style.height = `${Math.min(text.scrollHeight + 2, 240)}px`
  }

  /** Say that this person writes, but never while they write to some of the readers only (I8). */
  const announce = (active: boolean): void => {
    clearTimeout(quiet)
    channel?.presence(active ? WRITING : where)
    if (active) quiet = setTimeout(() => channel?.presence(where), WRITING_MS)
  }

  const post = async (): Promise<void> => {
    const words = text.value.trim()
    if (words === '' || send.disabled) {
      text.focus()
      return
    }
    send.disabled = true
    error.hidden = true
    const kept = restricted()
    const known = await readPeople()
    const mentions = namedIn(words, known).map((person) => person.id)
    try {
      await appendOperation({
        id: ctx.ids(),
        type: correcting === undefined ? COMMENT_ADDED : COMMENT_CORRECTED,
        at: ctx.clock(),
        actor,
        payload:
          correcting !== undefined
            ? { instanceId: id, corrects: correcting.id, text: words }
            : {
                instanceId: id,
                text: words,
                ...(kept ? { audience: 'deciders' } : {}),
                ...(answering === undefined ? {} : { replyTo: answering.id }),
                ...(about === undefined ? {} : { about }),
                ...(mentions.length === 0 ? {} : { mentions }),
              },
      })
    } catch (reason: unknown) {
      error.textContent = said(reason)
      error.hidden = false
      send.disabled = false
      text.focus()
      return
    }
    send.disabled = false
    text.value = ''
    unsent.delete(id)
    reset()
    grow()
    announce(false)
    await load()
    list.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }

  // ---- The picker after an @

  let offered: readonly InstanceReader[] = []
  let chosen = 0

  const closePicker = (): void => {
    picker.hidden = true
    offered = []
    text.removeAttribute('aria-activedescendant')
  }

  const choose = (person: InstanceReader): void => {
    const at = mentionAt(text.value, text.selectionStart)
    if (at === undefined) return
    const before = `${text.value.slice(0, at.from)}@${person.displayName} `
    text.value = before + text.value.slice(text.selectionStart).replace(/^ /, '')
    text.setSelectionRange(before.length, before.length)
    unsent.set(id, text.value)
    closePicker()
  }

  const drawPicker = (): void => {
    picker.replaceChildren(
      ...offered.map((person, index) =>
        h(
          'li',
          {
            id: `comment-person-${index}`,
            class: 'talk-person',
            role: 'option',
            aria: { selected: String(index === chosen) },
            dataset: { mention: person.id },
            // The box keeps the focus, so typing goes on after a tap.
            onPointerdown: (event) => {
              event.preventDefault()
              choose(person)
            },
          },
          avatar(person),
          h('span', null, person.displayName),
          person.decides ? h('span', { class: 'muted' }, 'decides') : null
        )
      )
    )
    picker.hidden = false
    text.setAttribute('aria-activedescendant', `comment-person-${chosen}`)
  }

  const offer = async (): Promise<void> => {
    if (mentionAt(text.value, text.selectionStart) === undefined) return closePicker()
    const known = await readPeople()
    const at = mentionAt(text.value, text.selectionStart)
    if (at === undefined || document.activeElement !== text) return closePicker()
    const able = restricted() ? known.filter((person) => person.decides) : known
    offered = peopleMatching(able, at.query).slice(0, PICKED)
    chosen = 0
    // A finished name, then a space: the reader goes on with their sentence.
    if (offered.length === 1 && at.query === `${offered[0]?.displayName} `) return closePicker()
    if (offered.length > 0) return drawPicker()
    text.removeAttribute('aria-activedescendant')
    picker.hidden = at.query.includes(' ') || at.query === ''
    picker.replaceChildren(
      h('li', { class: 'talk-nobody' }, `Nobody who may read this is called “${at.query}”.`)
    )
  }

  text.addEventListener('input', () => {
    grow()
    if (correcting === undefined) unsent.set(id, text.value)
    if (!restricted()) announce(text.value.trim() !== '')
    void offer()
  })
  text.addEventListener('blur', () => {
    closePicker()
    announce(false)
  })
  text.addEventListener('focus', () => void readPeople())
  text.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void post()
      return
    }
    if (event.key === 'Escape' && !picker.hidden) {
      event.stopPropagation()
      closePicker()
      return
    }
    if (offered.length === 0) return
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step !== 0) {
      event.preventDefault()
      chosen = (chosen + step + offered.length) % offered.length
      drawPicker()
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const person = offered[chosen]
      if (person !== undefined) choose(person)
    }
  })

  const showWriting = (present: readonly Present[]): void => {
    const others = present.filter((person) => person.id !== actor && person.where === WRITING)
    writing.textContent =
      others.length === 0
        ? ''
        : `${others.map((person) => person.displayName).join(' and ')} ${others.length === 1 ? 'is' : 'are'} writing`
  }

  return {
    watch: (scope, changed, presence, more) => {
      const real = ctx.watch(
        scope,
        (change) => {
          if (change.eventType.startsWith('comment.')) void load()
          changed?.(change)
        },
        (list) => {
          showWriting(list)
          presence?.(list)
        },
        more
      )
      channel = real
      return {
        ...real,
        presence: (next) => {
          where = next
          real.presence(next)
        },
      }
    },
    place: (next, known) => {
      view = next
      names = known
      // A draft that nobody has seen yet has nobody to talk to.
      if (view.status.state === 'draft' && view.version === 0) return
      let aside = host.querySelector<HTMLElement>('.desk-more')
      if (aside === null) {
        aside = h('aside', { class: 'desk-more' })
        const desk = host.querySelector('.desk')
        desk?.classList.add('desk-aside')
        ;(desk ?? host).append(aside)
      }
      aside.prepend(panel)
      grow()
      show()
      if (talk === undefined) void load()
    },
  }
}
