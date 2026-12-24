// Issue #290, RT-6, S04: a draft that moved to a newer version of its form.

import type { InstanceView } from '../../client/client.js'
import { answerText } from '../controls.js'
import type { JsonValue } from '../form.js'
import { humanize } from '../format.js'
import { h } from '../ui.js'

/** The rebind the read carries (RT-6, S04), narrowed from the generated type. */
export function reboundOf(value: unknown):
  | {
      readonly misfits: readonly { readonly key: string; readonly reason: string }[]
      readonly newRequired: readonly string[]
    }
  | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { misfits, newRequired } = value as { misfits?: unknown; newRequired?: unknown }
  return {
    misfits: Array.isArray(misfits)
      ? misfits.filter(
          (entry): entry is { key: string; reason: string } =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as { key?: unknown }).key === 'string' &&
            typeof (entry as { reason?: unknown }).reason === 'string'
        )
      : [],
    newRequired: Array.isArray(newRequired)
      ? newRequired.filter((key): key is string => typeof key === 'string')
      : [],
  }
}

/**
 * The draft moved to a newer version of the form since it was opened (RT-6,
 * S04). The page says so, highlights what needs an answer and deletes nothing
 * (A7); the engine kept every value.
 */
export function reboundNotice(view: InstanceView): readonly (HTMLElement | null)[] {
  const rebound = view.status.state === 'draft' ? reboundOf(view.rebound) : undefined
  if (rebound === undefined) return []
  const count = rebound.newRequired.length
  const labels = new Map(view.fields.map((entry) => [entry.key, entry.label]))
  return [
    h(
      'p',
      { class: 'warning', dataset: { formChanged: '' } },
      count === 0
        ? 'This form changed.'
        : `This form changed. ${count === 1 ? 'One new field needs' : `${count} new fields need`} your answer.`
    ),
    rebound.misfits.length === 0
      ? null
      : h(
          'ul',
          { class: 'misfits', dataset: { misfits: '' } },
          rebound.misfits.map((misfit) => {
            const value = view.values[misfit.key]
            return h(
              'li',
              { dataset: { misfit: misfit.key } },
              `${labels.get(misfit.key) ?? humanize(misfit.key)}: ${misfit.reason}. ${value === undefined ? 'The value is kept.' : `The value ${answerText(value as JsonValue)} is kept.`}`
            )
          })
        ),
  ]
}
