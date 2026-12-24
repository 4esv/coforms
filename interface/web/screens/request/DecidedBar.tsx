// After a decision (S16): the line at the top of the page says what happened and
// where the request is now, with the way back, and the bar at the end holds the
// next request that waits for the reader.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useNextTask } from '../../data/inbox.js'
import { to } from '../../lib/addresses.js'
import { count } from '../../lib/words.js'
import css from './decide.module.css'
import type { Decided } from './decided.js'

export function DecidedLine(props: {
  readonly done: Decided
  /** The read offers an undo of it still. */
  readonly undoable: boolean
  readonly onUndone: () => void
}): ReactNode {
  const { done } = props
  const line = useRef<HTMLElement>(null)
  const [refused, setRefused] = useState<string | undefined>(undefined)
  // The buttons that the reader pressed are gone, so the focus goes to what replaced them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new result takes the focus again
  useEffect(() => line.current?.focus({ preventScroll: true }), [done])
  return (
    <section
      ref={line}
      tabIndex={-1}
      className={css.decided}
      aria-label="Your decision is saved"
      data-decided={done.outcome}
    >
      <span className={css.decidedMark} aria-hidden="true">
        <Icon icon="check" size="sm" color="inherit" />
      </span>
      <p className={css.decidedWords} role="status">
        <strong>{`${done.title}.`}</strong> {refused ?? done.detail}
      </p>
      {done.undo === undefined || !props.undoable ? null : (
        <Button
          label="Undo"
          size="sm"
          data-undo-decision=""
          clickAction={async () => {
            const problem = await done.undo?.()
            if (problem === undefined) props.onUndone()
            else setRefused(problem.message)
          }}
        />
      )}
    </section>
  )
}

/** What another act of the reader did: the request was submitted, or a decision is undone. */
export function NewsLine(props: {
  readonly title: string
  readonly detail: string | undefined
}): ReactNode {
  return (
    <section className={css.decided} data-news="" aria-label="What you did">
      <span className={css.decidedMark} aria-hidden="true">
        <Icon icon="check" size="sm" color="inherit" />
      </span>
      <p className={css.decidedWords} role="status">
        <strong>{`${props.title}.`}</strong> {props.detail}
      </p>
    </section>
  )
}

/** Somebody else decided the step while the reader had it open (A4). */
export function OvertakenLine(props: { readonly who: string; readonly mine: string }): ReactNode {
  return (
    <section className={css.decided} data-overtaken="" aria-label="Decided by somebody else">
      <p className={css.decidedWords} role="status">
        <strong>{props.who}</strong> {props.mine}
      </p>
    </section>
  )
}

/** The next request that waits for the reader, by what it is about. */
export function NextBar({ after }: { readonly after: string }): ReactNode {
  const next = useNextTask(after)
  if (next === undefined) return null
  return (
    <section className={css.next} aria-label="Next request">
      <span className={css.nextCount}>
        {next.left === 0
          ? 'Nothing else is waiting on you.'
          : `${count(next.left, 'request')} waiting on you`}
      </span>
      {next.item === undefined ? (
        <Button label="Go to Inbox" href={to.inbox()} data-next="" />
      ) : (
        <span className={css.nextButton}>
          <Button
            label={`Next: ${next.item.subject}`}
            variant="primary"
            href={to.request(next.item.number)}
            data-next={next.item.number}
          />
        </span>
      )}
    </section>
  )
}
