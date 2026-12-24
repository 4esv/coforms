// A piece of a definition or an answer, to read and to copy. CodeBlock of the
// library writes a style into the document, which the page policy refuses
// (server/guard.ts), so its colours never showed and each page logged an error.

import { Button } from '@astryxdesign/core/Button'
import { type ReactNode, useState } from 'react'
import css from './code.module.css'

export function Code(props: {
  readonly code: string
  /** What it is: "Definition", "coforms.toml". */
  readonly title: string
  readonly isShort?: boolean
  readonly isWrapped?: boolean
}): ReactNode {
  const [copied, setCopied] = useState(false)
  return (
    <div
      className={css.code}
      data-short={props.isShort === true ? '' : undefined}
      data-wraps={props.isWrapped === true ? '' : undefined}
    >
      <div className={css.head}>
        <span className="truncate">{props.title}</span>
        <Button
          label={copied ? 'Copied' : 'Copy'}
          aria-label={`Copy ${props.title}`}
          size="sm"
          variant="ghost"
          onClick={() => {
            void navigator.clipboard.writeText(props.code).then(() => setCopied(true))
          }}
        />
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows scroll it */}
      <section className={css.text} tabIndex={0} aria-label={props.title}>
        <pre>{props.code}</pre>
      </section>
    </div>
  )
}
