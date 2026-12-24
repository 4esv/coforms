// The email that the server would have sent, as a mail program shows it. A link
// in a message opens its page as the person that the message went to.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState } from '../../../interface/web/ui/page.js'
import { usePhone } from '../../../interface/web/ui/table.js'
import { ORIGIN } from '../origin.js'
import type { DemoPerson } from '../worker.js'
import { type Mail, openMail, read, show, useHost } from './host.js'
import css from './outbox.module.css'

/** The words of a message without its first line, its links and its empty lines. */
const wordsOf = (mail: Mail): string =>
  (mail.message.text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^coforms$/i.test(line) && !line.includes(ORIGIN))
    .join(' ')

/** The page that a message is about. */
function linkOf(mail: Mail): string | undefined {
  const { text = '', html = '' } = mail.message
  const found = `${text}\n${html}`.match(/https:\/\/coforms\.preview[^\s"'<>)]*/)?.[0]
  return found === undefined ? undefined : pathOf(found)
}
const pathOf = (address: string): string => {
  const { pathname, search, hash } = new URL(address.replaceAll('&amp;', '&'))
  return pathname + search + hash
}

export function Outbox(): ReactNode {
  const { mails, people, ahead } = useHost()
  const phone = usePhone()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const list = useRef<HTMLUListElement>(null)
  const byEmail = useMemo(() => new Map(people.map((each) => [each.email, each])), [people])
  const words = query.trim().toLowerCase()
  const found = mails.filter((mail) =>
    `${byEmail.get(mail.message.to ?? '')?.displayName ?? ''} ${mail.message.to} ${mail.message.subject}`
      .toLowerCase()
      .includes(words)
  )
  const open = found.find((mail) => mail.id === chosen) ?? (phone ? undefined : found[0])
  const openId = open?.id
  const unread = open?.unread === true
  useEffect(() => {
    if (openId !== undefined && unread) read(openId)
  }, [openId, unread])

  const move = (event: KeyboardEvent): void => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (by === 0) return
    event.preventDefault()
    const rows = [...(list.current?.querySelectorAll('button') ?? [])]
    const next = rows[rows.indexOf(document.activeElement as HTMLButtonElement) + by]
    next?.focus()
    if (!phone) next?.click()
  }
  const time = (at: number): string => {
    const today = new Date(Date.now() + ahead).toDateString() === new Date(at).toDateString()
    return new Date(at).toLocaleString(
      'en-US',
      today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }
    )
  }
  const head = (
    <header className={css.head}>
      <div>
        <h1>Email outbox</h1>
        <p>What an installed server would have sent, newest first. No email leaves this page.</p>
      </div>
      <IconButton
        label="Close the outbox"
        icon={<Icon icon="close" size="sm" />}
        variant="ghost"
        onClick={() => show('product')}
        data-close-outbox=""
      />
    </header>
  )
  if (mails.length === 0) {
    return (
      <main className={css.outbox}>
        {head}
        <EmptyState
          title="No email yet"
          description="Submit or approve a request. The email to the next person appears here."
          action={<Button label="Back to CoForms" onClick={() => show('product')} />}
        />
      </main>
    )
  }
  return (
    <main className={css.outbox} data-reading={phone && open !== undefined ? '' : undefined}>
      {phone && open !== undefined ? null : head}
      <div className={css.body}>
        <section className={css.list} aria-label="Messages">
          <div className={css.find}>
            <TextInput
              type="search"
              label="Search email"
              isLabelHidden
              placeholder="Search person or subject"
              startIcon="search"
              hasClear
              size={phone ? 'md' : 'sm'}
              width="100%"
              value={query}
              onChange={setQuery}
            />
          </div>
          {found.length === 0 ? (
            <EmptyState compact title="No email matches" />
          ) : (
            <ul ref={list} onKeyDown={move}>
              {found.map((mail) => (
                <li key={mail.id}>
                  <button
                    type="button"
                    onClick={() => setChosen(mail.id)}
                    aria-current={mail.id === openId}
                    data-mail={mail.message.to}
                    data-unread={mail.unread ? '' : undefined}
                  >
                    <span className={css.line}>
                      <strong>
                        {byEmail.get(mail.message.to ?? '')?.displayName ?? mail.message.to}
                      </strong>
                      <time>{time(mail.at)}</time>
                    </span>
                    <span className={css.subject}>{mail.message.subject}</span>
                    <span className={css.words}>{wordsOf(mail)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {open === undefined ? null : (
          <Message
            key={open.id}
            mail={open}
            to={byEmail.get(open.message.to ?? '')}
            onBack={phone ? () => setChosen(undefined) : undefined}
          />
        )}
      </div>
    </main>
  )
}

function Message(props: {
  readonly mail: Mail
  readonly to: DemoPerson | undefined
  readonly onBack: (() => void) | undefined
}): ReactNode {
  const { mail, to, onBack } = props
  const link = linkOf(mail)
  return (
    <article className={css.message} aria-label={mail.message.subject}>
      <header>
        {onBack === undefined ? null : (
          <button type="button" className={css.back} onClick={onBack}>
            <Icon icon="chevronLeft" size="sm" color="inherit" />
            All email
          </button>
        )}
        <h2>{mail.message.subject}</h2>
        <div className={css.to}>
          <Avatar name={to?.displayName ?? '?'} size={32} tooltip={false} alt="" />
          <div className={css.toWhom}>
            <span>
              To <strong>{to?.displayName ?? mail.message.to}</strong>
            </span>
            <span>{to === undefined ? null : mail.message.to}</span>
          </div>
          <time>
            {new Date(mail.at).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })}
          </time>
        </div>
        {link === undefined || to === undefined ? null : (
          <Button
            label={`Open as ${to.displayName}`}
            variant="primary"
            size={onBack === undefined ? 'sm' : 'md'}
            onClick={() => openMail(to.id, link)}
            data-open-mail=""
          />
        )}
      </header>
      <Letter mail={mail} onLink={(url) => to !== undefined && openMail(to.id, url)} />
    </article>
  )
}

/** Nothing of a message runs, loads or sends here. */
const REFUSED = 'script, style, link, meta, base, iframe, object, embed, form, input, button'
const STYLE = 'data-message-style'

/** The message on white, apart from the styles of this page, as a mail program shows it. */
function Letter(props: { readonly mail: Mail; readonly onLink: (url: string) => void }): ReactNode {
  const { html, text } = props.mail.message
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (host.current === null || html === undefined) return
    const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: 'open' })
    // The policy refuses style attributes in markup, so each waits under another name.
    // The style element is for a dark mail program, and this message is on white.
    const named = html
      .replace(/<style\b.*?<\/style>/gis, '')
      .replace(/(<[a-z][^<>]*?\s)style=/gi, `$1${STYLE}=`)
    const page = new DOMParser().parseFromString(named, 'text/html')
    for (const element of page.querySelectorAll(REFUSED)) element.remove()
    const box = document.createElement('div')
    box.style.cssText = page.body.getAttribute(STYLE) ?? ''
    box.append(...page.body.childNodes)
    for (const element of box.querySelectorAll<HTMLElement>('*')) {
      const style = element.getAttribute(STYLE)
      for (const { name } of [...element.attributes]) {
        if (name === STYLE || name.startsWith('on')) element.removeAttribute(name)
      }
      if (style !== null) element.style.cssText = style
    }
    root.replaceChildren(box)
  }, [html])
  if (html === undefined) return <pre className={css.plain}>{text}</pre>
  const follow = (event: React.MouseEvent): void => {
    event.preventDefault()
    const link = event.nativeEvent
      .composedPath()
      .find((each): each is HTMLAnchorElement => each instanceof HTMLAnchorElement)
    const href = link?.getAttribute('href')
    if (href?.startsWith(ORIGIN)) props.onLink(pathOf(href))
  }
  return (
    <div className={css.paper}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the links inside have the keys */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the links inside have the keys */}
      <div ref={host} onClick={follow} data-letter="" />
    </div>
  )
}
