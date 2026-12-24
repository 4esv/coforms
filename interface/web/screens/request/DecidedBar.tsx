// The place of the decision after the decision (S16): what happened, a way to
// take it back, and the next request that waits for the reader.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useNextTask } from '../../data/inbox.js'
import { to } from '../../lib/addresses.js'
import { count } from '../../lib/words.js'
import css from './decide.module.css'
import type { Decided } from './decided.js'

export function DecidedBar(props: {
  readonly done: Decided
  /** The read offers an undo of it still. */
  readonly undoable: boolean
  readonly onUndone: () => void
}): ReactNode {
  const { done } = props
  const bar = useRef<HTMLElement>(null)
  const next = useNextTask(done.instanceId)
  const [refused, setRefused] = useState<string | undefined>(undefined)
  // The buttons that the reader pressed are gone, so the focus goes to what replaced them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new result takes the focus again
  useEffect(() => bar.current?.focus({ preventScroll: true }), [done])
  return (
    <section
      ref={bar}
      tabIndex={-1}
      className={css.decided}
      aria-label="Your decision is saved"
      data-decided={done.outcome}
    >
      <span className={css.decidedMark} aria-hidden="true">
        <Icon icon="check" size="sm" color="inherit" />
      </span>
      <div className={css.decidedWords} role="status">
        <strong>{done.title}</strong>
        <span>{refused ?? done.detail}</span>
      </div>
      <div className={css.decidedActions}>
        {done.undo === undefined || !props.undoable ? null : (
          <Button
            label="Undo"
            data-undo-decision=""
            clickAction={async () => {
              const problem = await done.undo?.()
              if (problem === undefined) props.onUndone()
              else setRefused(problem.message)
            }}
          />
        )}
        {next === undefined ? null : next.item === undefined ? (
          <Button label="Go to Inbox" href={to.inbox()} data-next="" />
        ) : (
          <Button
            label={`Next: ${next.item.number}`}
            variant="primary"
            href={to.request(next.item.number)}
            tooltip={`${next.item.subject}. ${count(next.left, 'request')} assigned to you.`}
            data-next={next.item.number}
          />
        )}
      </div>
    </section>
  )
}
