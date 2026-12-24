// A message as a mail program shows it: on white, apart from the styles of the
// page. The policy of the page refuses style attributes in markup, so the message
// is parsed first and its styles are set one element at a time (server/guard.ts).

import { type ReactNode, useEffect, useRef } from 'react'
import css from './email.module.css'

/** Nothing of a message runs, loads or sends in the preview. */
const REFUSED = 'script, style, link, meta, base, iframe, object, embed, form, input, button'

const STYLE = 'data-message-style'

function draw(host: HTMLElement, html: string): void {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  // Even a parser reports a style attribute to the policy, so it waits under another name.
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
}

export function MessageFrame(props: { readonly html: string; readonly phone: boolean }): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (host.current !== null) draw(host.current, props.html)
  }, [props.html])
  return (
    <div className={css.paper} data-phone={props.phone ? '' : undefined}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a sample link leads nowhere */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a sample link leads nowhere */}
      <div ref={host} data-message="" onClick={(event) => event.preventDefault()} />
    </div>
  )
}
