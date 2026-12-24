// Issue #240, SE-1, SE-2, I3, I13, ADR 0003: the mail transport of the worker.
// What a message says is in message.ts, and the samples that an administrator
// reads are in messageSamples.ts.
//
// A missing SMTP URL is not an error (SE-1): the worker reports the queued
// work and sends nothing, so a small installation runs without a mail server.
// A configured URL is a real SMTP transport (Mailpit in dev and CI, the
// installation's server in production); there is no fake sink in this path.

import { createTransport, type Transporter } from 'nodemailer'
import type { Config } from './config.js'
import { type MailEntry, type MailSite, renderMail } from './message.js'

export type { MailEntry, MailFacts, MailSite, RenderedMail } from './message.js'
export { renderMail } from './message.js'
export { MAIL_LABELS, type MailTemplate, templateCatalog } from './messageSamples.js'

/** The one SMTP transport of a worker, and the way to close it (SE-1). */
export type Mailer = {
  readonly send: (entry: MailEntry) => Promise<void>
  readonly verify: () => Promise<void>
  readonly close: () => void
}

/**
 * Create the worker's SMTP transport, or undefined when the configuration has
 * no SMTP URL (SE-1). One transport lives for the life of the worker.
 */
export function createMailer(config: Config): Mailer | undefined {
  const smtpUrl = config.mail.smtpUrl.trim()
  if (smtpUrl === '') return undefined
  const transport: Transporter = createTransport(smtpUrl)
  return {
    send: async (entry) => {
      const { to, subject, text, html } = renderMail(entry, { ...siteOf(config), now: Date.now() })
      await transport.sendMail({
        from: senderOf(config),
        to,
        subject,
        text,
        html,
        headers: {
          // An answer of an absent person's mailbox helps nobody (RFC 3834).
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          ...threadOf(entry, config.publicUrl),
        },
      })
    },
    verify: async () => {
      await transport.verify()
    },
    close: () => {
      transport.close()
    },
  }
}

/** What the emails and the printed requests of an installation share. */
export function siteOf(config: Config): Omit<MailSite, 'now'> {
  const { organization, publicUrl, timeZone } = config
  return { organization, publicUrl, timeZone }
}

/** The sender with a name, unless the configuration gives one with the address. */
function senderOf({ mail, organization }: Config): string | { name: string; address: string } {
  if (mail.from.includes('<')) return mail.from
  return { name: organization === '' ? 'CoForms' : `${organization} CoForms`, address: mail.from }
}

/** The emails of one request refer to one message, so a mail program shows them together. */
function threadOf(entry: MailEntry, publicUrl: string): Readonly<Record<string, string>> {
  if (entry.instanceId === undefined || !URL.canParse(publicUrl)) return {}
  const id = entry.instanceId.replace(/[^\w-]/g, '')
  return { References: `<request-${id}@${new URL(publicUrl).hostname}>` }
}

/**
 * Check the configured SMTP connection for `coforms doctor` (DE-5, SE-1). A
 * missing SMTP URL is a passing, optional check: the worker leaves the outbox
 * queued and sends nothing.
 */
export async function checkMail(config: Config): Promise<{ ok: boolean; detail: string }> {
  const smtpUrl = config.mail.smtpUrl.trim()
  if (smtpUrl === '') {
    return { ok: true, detail: 'not configured; the worker leaves the outbox queued' }
  }
  const mailer = createMailer(config)
  if (mailer === undefined) return { ok: true, detail: 'not configured' }
  try {
    await mailer.verify()
    return { ok: true, detail: `${redactUrl(smtpUrl)} as ${config.mail.from}` }
  } catch (error) {
    return { ok: false, detail: errorText(error) }
  } finally {
    mailer.close()
  }
}

/** Hide the credentials of an SMTP URL before `doctor` prints it. */
function redactUrl(value: string): string {
  try {
    const url = new URL(value)
    if (url.password !== '') url.password = '***'
    if (url.username !== '') url.username = '***'
    return url.toString()
  } catch {
    return 'the configured SMTP URL'
  }
}

/** The message of an unknown error. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
