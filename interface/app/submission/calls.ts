// SE-6, A4, ADR 0023: what the submission sent to other systems and whether it
// arrived, with one more try for a person who may make it. The server decides
// who that is (A9).

import type { InstanceCall } from '../../client/client.js'
import { retryInstanceCall } from '../../client/client.js'
import { callWords } from '../connections.js'
import { humanize, reasonOf } from '../format.js'
import { when } from '../parts.js'
import { button, h, relativeTime } from '../ui.js'
import type { Desk, Facts } from './desk.js'
import { part, wide } from './history.js'

export function sentCalls(desk: Desk, facts: Facts): HTMLElement | null {
  const calls = facts.calls ?? []
  if (calls.length === 0) return null
  const troubled = calls.some((call) => callWords(call).tone === 'bad')
  return part(
    'calls',
    'Sent to other systems',
    { calls: '' },
    wide() || troubled,
    h(
      'ul',
      { class: 'mail' },
      calls.map((call) => sentCall(desk, facts, call))
    )
  )
}

function sentCall(desk: Desk, facts: Facts, call: InstanceCall): HTMLElement {
  const words = callWords(call)
  const [connector = '', operation = ''] = call.operation.split('.')
  const state = h('span', { class: `mail-status call-${words.tone}` }, words.text)
  const mayRetry = facts.view.canReassign || desk.ctx.can('org.connectors')
  const retry = button({
    label: 'Send again',
    icon: 'send',
    kind: 'quiet',
    dataset: { callRetry: '' },
    onClick: () => {
      retry.disabled = true
      retryInstanceCall(desk.id, call.id)
        .then(() => desk.render('It goes out again in a moment'))
        .catch((error: unknown) => {
          retry.disabled = false
          state.textContent = reasonOf(error)
        })
    },
  })
  return h(
    'li',
    { dataset: { callRow: call.id, callStatus: call.status } },
    h(
      'span',
      { class: 'mail-what' },
      h(
        'span',
        null,
        `${humanize(connector)}: ${humanize(operation).toLowerCase()} `,
        when(
          call.sentAt ?? call.createdAt,
          relativeTime(call.sentAt ?? call.createdAt, desk.ctx.now()),
          'small muted'
        )
      ),
      state
    ),
    words.retry && mayRetry ? retry : null
  )
}
