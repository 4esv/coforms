// The email of the whole server. The templates are served today; the delivery
// across requests is a read of a newer server (`listMail`, `resendMailById`), and
// without it the page has no Delivery tab. Only this file knows the difference.

import * as client from '../../../client/client.js'
import { type Problem, problemOf } from '../../lib/errors.js'

export type MailStatus = 'queued' | 'sent' | 'failed' | 'suppressed'

export interface Mail {
  readonly id: string
  readonly status: MailStatus
  readonly template: string
  readonly to?: { readonly id?: string; readonly displayName?: string; readonly email?: string }
  readonly request?: {
    readonly id: string
    readonly number: string
    readonly flowSlug: string
    readonly flowTitle: string
  }
  readonly step?: string
  readonly createdAt: number
  readonly sentAt?: number
  readonly attempts: number
  readonly lastError?: string
  readonly canResend: boolean
}
export interface MailPage {
  readonly items: readonly Mail[]
  readonly counts: Readonly<Record<MailStatus, number>>
  readonly nextBefore?: number
}
export interface MailFilter {
  readonly status: string
  readonly template: string
  readonly form: string
  readonly q: string
  /** `2026-11-01..2026-11-30`, or empty. */
  readonly period: string
}

interface MailClient {
  readonly listMail: (
    status?: string,
    template?: string,
    flow?: string,
    request?: string,
    q?: string,
    from?: string,
    to?: string,
    before?: number,
    limit?: number
  ) => Promise<MailPage>
  readonly resendMailById: (mailId: string) => Promise<unknown>
}
const served = client as unknown as Partial<MailClient>

/** Whether the server lists the email of every request. */
export const hasDelivery = typeof served.listMail === 'function'

const some = (text: string): string | undefined => (text === '' ? undefined : text)

export async function readMail(
  filter: MailFilter,
  before?: number,
  limit = 100
): Promise<MailPage> {
  if (served.listMail === undefined) throw new Error('this server lists no email')
  return served.listMail(
    some(filter.status),
    some(filter.template),
    some(filter.form),
    undefined,
    some(filter.q),
    some(filter.period.split('..')[0] ?? ''),
    some(filter.period.split('..')[1] ?? ''),
    before,
    limit
  )
}

/** Send one again; answers why it was refused. */
export async function resend(id: string): Promise<Problem | undefined> {
  try {
    await served.resendMailById?.(id)
    return undefined
  } catch (error: unknown) {
    return problemOf(error)
  }
}
