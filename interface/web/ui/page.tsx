// The frame of a page: its header, its tabs, its regions, and what shows while
// a region has nothing to show yet. The shell around it stays (shell/Shell.tsx).

import { Button } from '@astryxdesign/core/Button'
import { EmptyState as AstryxEmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { type ReactNode, useEffect, useState } from 'react'
import { to } from '../lib/addresses.js'
import type { Problem } from '../lib/errors.js'
import css from './page.module.css'

/** Name the page in the title of the document. */
export function usePageTitle(title: string | undefined): void {
  useEffect(() => {
    if (title !== undefined) document.title = `${title} - CoForms`
  }, [title])
}

/** A page: a header that stays and a body that fills the rest. */
export function Page(props: {
  readonly header?: ReactNode
  readonly children: ReactNode
  /** `fill`: the body scrolls its own regions, as a table does. `scroll`: the page scrolls. */
  readonly body?: 'fill' | 'scroll'
  /** The widest that text and settings get; a table takes the whole width. */
  readonly width?: 'full' | 'text' | 'form'
}): ReactNode {
  const { body = 'scroll', width = 'full' } = props
  return (
    <div className={css.page}>
      {props.header}
      <div className={css.body} data-body={body}>
        {width === 'full' ? (
          props.children
        ) : (
          <div className={css.column} data-width={width}>
            {props.children}
          </div>
        )}
      </div>
    </div>
  )
}

/** The title of a page, one line about it only when it adds something, and its actions. */
export function PageHeader(props: {
  readonly title: string
  readonly description?: ReactNode
  /** At the end: secondary actions first, the one primary button last. */
  readonly actions?: ReactNode
  /** Beside the title: a status. */
  readonly badge?: ReactNode
  /** Under the title: a TabList. */
  readonly tabs?: ReactNode
}): ReactNode {
  usePageTitle(props.title)
  return (
    <header className={css.header} data-tabs={props.tabs === undefined ? undefined : ''}>
      <div className={css.titleRow}>
        <div className={css.titles}>
          <Heading level={1}>{props.title}</Heading>
          {props.badge}
        </div>
        {props.actions === undefined ? null : <div className={css.actions}>{props.actions}</div>}
      </div>
      {props.description === undefined ? null : (
        <p className={css.description}>{props.description}</p>
      )}
      {props.tabs}
    </header>
  )
}

/** One part of a page with a title of its own. */
export function PageSection(props: {
  readonly title: string
  readonly note?: ReactNode
  readonly actions?: ReactNode
  readonly children: ReactNode
  readonly id?: string
  /** What stands around it says the title already; a screen reader still hears it. */
  readonly isTitleHidden?: boolean
}): ReactNode {
  return (
    <section className={css.section} id={props.id} aria-label={props.title}>
      <div className={css.sectionHead}>
        <span className={props.isTitleHidden === true ? 'sr-only' : undefined}>
          <Heading level={2}>{props.title}</Heading>
        </span>
        {props.note === undefined ? null : <span className={css.note}>{props.note}</span>}
        {props.actions === undefined ? null : <div className={css.actions}>{props.actions}</div>}
      </div>
      {props.children}
    </section>
  )
}

/** Nothing here yet, or nothing that matches: what it is, and the way on. */
export function EmptyState(props: {
  readonly title: string
  readonly description?: string
  readonly action?: ReactNode
  readonly compact?: boolean
  /** It is the whole page, so its title is the first heading. */
  readonly page?: boolean
}): ReactNode {
  return (
    <div className={css.empty}>
      <AstryxEmptyState
        title={props.title}
        headingLevel={props.page === true ? 1 : 2}
        isCompact={props.compact === true}
        {...(props.description === undefined ? {} : { description: props.description })}
        {...(props.action === undefined ? {} : { actions: props.action })}
      />
    </div>
  )
}

/** A read that failed: what, why and a way on. Refused reads have words of their own. */
export function ErrorState(props: {
  readonly problem: Problem
  /** What did not load: "The requests". */
  readonly what?: string
  readonly onRetry?: () => void
  readonly compact?: boolean
  /** Nothing else stands on the page. */
  readonly page?: boolean
}): ReactNode {
  const { problem, what = 'This page', compact = false, page = false } = props
  if (problem.kind === 'no-access')
    return <NoAccess reason={problem.message} compact={compact} page={page} />
  if (problem.kind === 'not-found') {
    return (
      <EmptyState
        title={`${what} does not exist, or you do not have access to it`}
        action={<Button label="Go to Inbox" href={to.inbox()} />}
        compact={compact}
        page={page}
      />
    )
  }
  return (
    <EmptyState
      title={problem.kind === 'offline' ? 'You are offline' : `${what} did not load`}
      description={
        problem.kind === 'offline' ? 'This loads when the connection returns.' : problem.message
      }
      {...(props.onRetry === undefined
        ? {}
        : { action: <Button label="Try again" onClick={props.onRetry} /> })}
      compact={compact}
      page={page}
    />
  )
}

/** The session may not open this. The server said so; the page never decides it (A9). */
export function NoAccess(props: {
  readonly reason?: string
  readonly compact?: boolean
  readonly page?: boolean
}): ReactNode {
  return (
    <EmptyState
      title="You do not have access to this page"
      description={props.reason ?? 'An administrator can give you access.'}
      action={<Button label="Go to Inbox" href={to.inbox()} />}
      compact={props.compact === true}
      page={props.page === true}
    />
  )
}

/** Show a skeleton only when a read takes long enough to notice. */
export function useSlow(waiting: boolean, afterMs = 150): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!waiting) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), afterMs)
    return () => clearTimeout(timer)
  }, [waiting, afterMs])
  return waiting && slow
}

/** Lines of text that are on their way, in the place where they will stand. */
export function TextSkeleton({ lines = 3 }: { readonly lines?: number }): ReactNode {
  return (
    <div className={css.skeleton} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity
        <Skeleton key={index} height={14} width={`${[92, 78, 64][index % 3]}%`} index={index} />
      ))}
    </div>
  )
}
