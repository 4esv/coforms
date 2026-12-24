// A text that a machine reads, as it is: a definition, an answer of another
// system, a query. It scrolls inside itself, by the keyboard too, and one button
// copies it. The page policy forbids a style that a script writes into the page
// (server/guard.ts), so this is ours and not the one of the library.

import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { useToast } from '@astryxdesign/core/Toast'
import type { ReactNode } from 'react'
import css from './code.module.css'
import { CopyIcon } from './icons.js'

export interface CodeViewProps {
  readonly code: string
  /** The name of the text, for the reader of a screen too. */
  readonly title: string
  /** Whether long lines wrap, for a sentence more than for a tree. */
  readonly wraps?: boolean
  readonly height?: 'short' | 'tall'
}

export function CodeView({ code, title, wraps, height = 'tall' }: CodeViewProps): ReactNode {
  const toast = useToast()
  return (
    <figure className={css.code} data-code="">
      <figcaption>
        <span className="truncate">{title}</span>
        <IconButton
          label={`Copy ${title}`}
          tooltip="Copy"
          size="sm"
          variant="ghost"
          icon={<Icon icon={CopyIcon} size="xsm" color="secondary" />}
          onClick={() =>
            void navigator.clipboard.writeText(code).then(() => toast({ body: 'Copied' }))
          }
        />
      </figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a text that scrolls is read with the arrow keys */}
      <section tabIndex={0} aria-label={title} data-height={height} data-wraps={wraps}>
        <pre>{colored(code)}</pre>
      </section>
    </figure>
  )
}

/** A string with the colon of a key, a string, a number, a word of JSON. */
const TOKENS =
  /("(?:[^"\\\n]|\\.)*")(\s*:)?|(?<![\w.])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.])|\b(?:true|false|null)\b/g

/** The parts of a JSON text in their colours; any other text stays plain. */
function colored(code: string): ReactNode {
  if (!/^\s*[[{]/.test(code)) return code
  const parts: ReactNode[] = []
  let from = 0
  for (const match of code.matchAll(TOKENS)) {
    const [whole, string, colon] = match
    const text = string ?? whole
    const kind = colon !== undefined ? css.key : string !== undefined ? css.string : css.value
    if (match.index > from) parts.push(code.slice(from, match.index))
    parts.push(
      <span key={match.index} className={kind}>
        {text}
      </span>
    )
    from = match.index + text.length
  }
  return [...parts, code.slice(from)]
}
