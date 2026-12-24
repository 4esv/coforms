// A message as a mail program shows it: on white, apart from the styles of the
// page. The policy of the page refuses style attributes in markup, so the message
// is parsed first and its styles are set one element at a time (server/guard.ts).

import { type ReactNode, useEffect, useRef } from 'react'
import css from './email.module.css'

/** Nothing of a message runs, loads or sends in the preview. */
const REFUSED = 'script, style, link, meta, base, iframe, object, embed, form, input, button'

function draw(host: HTMLElement, html: string): void {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const page = new DOMParser().parseFromString(html, 'text/html')
  for (const element of page.querySelectorAll(REFUSED)) element.remove()
  const box = document.createElement('div')
  box.style.cssText = page.body.getAttribute('style') ?? ''
  box.append(...page.body.childNodes)
  for (const element of box.querySelectorAll<HTMLElement>('*')) {
    const style = element.getAttribute('style')
    for (const { name } of [...element.attributes]) {
      if (name === 'style' || name.startsWith('on')) element.removeAttribute(name)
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
