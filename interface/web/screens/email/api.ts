// The email of the whole server: what became of every message, and the way to
// send one again.

import { listMail, type MailDelivery, resendMail } from '../../../client/client.js'
import { type Problem, problemOf } from '../../lib/errors.js'

export type MailStatus = 'queued' | 'sent' | 'failed' | 'suppressed'

export interface Mail extends MailDelivery {
  readonly status: MailStatus
}
export interface MailPage {
  readonly items: readonly Mail[]
  readonly counts: Readonly<Record<MailStatus, number>>
  readonly nextBefore?: string
}
export interface MailFilter {
  readonly status: string
  readonly template: string
  readonly form: string
  readonly q: string
  /** `2026-11-01..2026-11-30`, or empty. */
  readonly period: string
}

const some = (text: string): string | undefined => (text === '' ? undefined : text)

export async function readMail(
  filter: MailFilter,
  before?: string,
  limit = 100
): Promise<MailPage> {
  return (await listMail(
    some(filter.status),
    some(filter.template),
    some(filter.form),
    undefined,
    some(filter.q),
    some(filter.period.split('..')[0] ?? ''),
    some(filter.period.split('..')[1] ?? ''),
    before,
    limit
  )) as MailPage
}

/** Send one again; answers why it was refused. */
export async function resend(id: string): Promise<Problem | undefined> {
  try {
    await resendMail(id)
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}
