// Issue #290, S16, WF-5, VT-1: the moment after an action. What happened,
// Undo while the read allows it, and the next task of the reader one tap away.

import { type InstanceView, readInbox } from '../../client/client.js'
import { humanize, reasonOf } from '../format.js'
import { readRows, readTitles } from '../rows.js'
import { h, icon } from '../ui.js'
import type { Desk } from './desk.js'

const EVENT_UNDONE = 'event.undone@1'

const UNDONE = 'Undone'

/** The reason the notification's Undo records (S16, WF-5). */
const TOAST_UNDO_REASON = 'Undone from the notification'

/**
 * The notification after an action (S16), while the read says the reader may
 * undo the action they just made. The history keeps Undo with a typed reason
 * after it is gone (WF-5).
 */
export function after(
  desk: Desk,
  view: InstanceView | undefined,
  flash: string,
  onward: boolean
): HTMLElement {
  const { ctx } = desk
  const undoable = view?.undoable
  const bar = h(
    'p',
    { class: 'toast', role: 'status', dataset: { toast: '' } },
    h('span', null, /[.!?]$/.test(flash) ? flash : `${flash}.`)
  )
  // An undo is not offered for an undo: the history holds both.
  const offers = view !== undefined && flash !== UNDONE
  if (offers && undoable?.actor === ctx.actor && undoable.until > ctx.now()) {
    bar.append(
      ' ',
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-quiet',
          dataset: { toastUndo: '' },
          onClick: () => {
            void desk.act({
              intents: [
                {
                  type: EVENT_UNDONE,
                  payload: {
                    eventId: undoable.seq,
                    reason: TOAST_UNDO_REASON,
                    version: view.version,
                  },
                },
              ],
              said: () => UNDONE,
              fail: (error) => bar.append(h('span', { class: 'error' }, reasonOf(error))),
            })
          },
        },
        'Undo',
        h('span', { class: 'sr-only' }, '.')
      )
    )
  }
  const next = h('div', { class: 'after-next' })
  if (onward && ctx.session !== undefined) void showNext(desk, next)
  return h('div', { class: `after${onward ? ' after-onward' : ''}` }, bar, next)
}

/** The next task that waits for the reader, the one due first in front (VT-1). */
async function showNext(desk: Desk, host: HTMLElement): Promise<void> {
  const { ctx, id } = desk
  try {
    const [held, open] = await Promise.all([readInbox('my'), readInbox('available')])
    const tasks = [...held, ...open]
      .filter((item) => item.instanceId !== id && item.state !== 'draft')
      .filter((item, at, all) => all.findIndex((e) => e.instanceId === item.instanceId) === at)
      .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity))
    const [first] = tasks
    if (ctx.signal.aborted) return
    if (first === undefined) {
      host.replaceChildren(
        h('a', { class: 'next-task', href: '/' }, 'Nothing else waits for you', icon('right'))
      )
      return
    }
    const [titles, rows] = await Promise.all([
      readTitles(),
      readRows({ q: first.instanceId, limit: 1 }),
    ])
    const row = rows?.find((entry) => entry.id === first.instanceId)
    const title = row?.flowTitle ?? titles.get(first.flowSlug)?.title ?? humanize(first.flowSlug)
    host.replaceChildren(
      h(
        'a',
        {
          class: 'next-task',
          href: `/?flow=${encodeURIComponent(first.flowSlug)}&instance=${encodeURIComponent(first.instanceId)}`,
          dataset: { nextTask: first.instanceId },
        },
        h(
          'span',
          null,
          h(
            'span',
            { class: 'muted' },
            tasks.length === 1 ? 'Last one: ' : `Next of ${tasks.length}: `
          ),
          h('strong', null, title),
          row?.starter === undefined
            ? null
            : h('span', { class: 'muted' }, ` from ${row.starter.displayName}`)
        ),
        icon('right')
      )
    )
  } catch {
    // The next task is a convenience: Home lists it too.
  }
}
