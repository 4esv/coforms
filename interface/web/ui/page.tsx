// The frame of a page: its header, its tabs, its regions, and what shows while
// a region has nothing to show yet. The shell around it stays (shell/Shell.tsx).

import { Button } from '@astryxdesign/core/Button'
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu'
import { EmptyState as AstryxEmptyState } from '@astryxdesign/core/EmptyState'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { type ComponentProps, type ReactNode, useEffect, useState } from 'react'
import { to } from '../lib/addresses.js'
import { arrived } from '../lib/arrival.js'
import type { Problem } from '../lib/errors.js'
import css from './page.module.css'
import { usePhone } from './phone.js'

/** Name the page in the title of the document, and to who hears it. */
export function usePageTitle(title: string | undefined): void {
  useEffect(() => {
    if (title === undefined) return
    document.title = `${title} - CoForms`
    arrived(title)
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

/** One thing that the header of a page does. */
export interface PageAct {
  readonly label: string
  readonly onClick?: () => void
  readonly href?: string
  /** The one that the person came to do. A page has one at the most. */
  readonly primary?: boolean
  readonly icon?: ComponentProps<typeof Icon>['icon']
  readonly disabled?: boolean
  /** The address is a file to keep. */
  readonly download?: boolean
  /** How a suite finds it: `data-new-form`. */
  readonly mark?: `data-${string}`
}

/** The look of facts in a line under a title, for a header that draws them itself. */
export const facts = css.facts ?? ''

/** Where a page belongs, and the way back to it. */
export function ParentLink(props: {
  readonly parent: { readonly label: string; readonly href: string }
  /** What the page is called there when its title does not say it: the number of a request. */
  readonly here?: ReactNode
}): ReactNode {
  return (
    <nav className={css.parent} aria-label="Back">
      <Link href={props.parent.href} color="inherit">
        <Icon icon="chevronLeft" size="xsm" color="inherit" />
        {props.parent.label}
      </Link>
      {props.here === undefined ? null : (
        <>
          <span aria-hidden="true">/</span>
          <span className="tnum">{props.here}</span>
        </>
      )}
    </nav>
  )
}

function ActButton({ act }: { readonly act: PageAct }): ReactNode {
  return (
    <Button
      label={act.label}
      size="sm"
      variant={act.primary === true ? 'primary' : 'secondary'}
      {...(act.icon === undefined ? {} : { icon: <Icon icon={act.icon} size="sm" /> })}
      {...(act.href === undefined ? {} : { href: act.href })}
      {...(act.onClick === undefined ? {} : { onClick: act.onClick })}
      isDisabled={act.disabled === true}
      {...{
        ...(act.download === true ? { download: '' } : {}),
        ...(act.mark === undefined ? {} : { [act.mark]: '' }),
      }}
    />
  )
}

/**
 * The head of every page: where it belongs, its title and state, what it does,
 * its facts and its tabs, always in this order. The actions stand at the end of
 * the first line, the primary one last and "More" after it. On a phone only the
 * primary one stays beside the title, and the others are in "More".
 */
export function PageHeader(props: {
  readonly title: string
  /** The title of the document, when it says more than that of the page. */
  readonly documentTitle?: string
  readonly parent?: { readonly label: string; readonly href: string }
  /** After the parent: the number of a request. */
  readonly here?: ReactNode
  /** In the place of the parent, where the page stands in a pane: a link to the whole page. */
  readonly start?: ReactNode
  /** Before the title: the avatar of a person. */
  readonly mark?: ReactNode
  /** Beside the title: a status. */
  readonly badge?: ReactNode
  /** Under the title: one line that says what the title does not. */
  readonly description?: ReactNode
  /** Under the title: who, when, how many; a dot stands between them. */
  readonly facts?: readonly ReactNode[]
  readonly acts?: readonly PageAct[]
  /** What seldom happens, behind "More". */
  readonly more?: readonly DropdownMenuOption[]
  readonly moreLabel?: string
  /** What is no button: a layout to choose, who else is here. Before the actions. */
  readonly controls?: ReactNode
  /** Under it all: `ViewTabs`. */
  readonly tabs?: ReactNode
  /** The level of its heading; 2 in a pane of another page. */
  readonly level?: 1 | 2
}): ReactNode {
  const { acts = [], more = [], facts: said = [], level = 1 } = props
  const phone = usePhone()
  usePageTitle(level === 1 ? (props.documentTitle ?? props.title) : undefined)
  const primary = acts.filter((act) => act.primary === true)
  const beside = phone ? primary : [...acts.filter((act) => act.primary !== true), ...primary]
  const behind: DropdownMenuOption[] = [
    ...acts
      .filter((act) => !beside.includes(act))
      .map((act) => ({
        label: act.label,
        isDisabled: act.disabled === true,
        ...(act.href === undefined ? {} : { href: act.href }),
        ...(act.onClick === undefined ? {} : { onClick: act.onClick }),
      })),
    ...more,
  ]
  const end =
    beside.length + behind.length === 0 && props.controls === undefined ? null : (
      <div className={css.actions}>
        {props.controls}
        {beside.map((act) => (
          <ActButton key={act.label} act={act} />
        ))}
        {behind.length === 0 ? null : (
          <MoreMenu
            label={props.moreLabel ?? 'More actions'}
            size="sm"
            alignment="end"
            items={behind}
            data-more=""
          />
        )}
      </div>
    )
  const start =
    props.start ??
    (props.parent === undefined ? undefined : (
      <ParentLink
        parent={props.parent}
        {...(props.here === undefined ? {} : { here: props.here })}
      />
    ))
  return (
    <header
      className={css.header}
      data-tabs={props.tabs === undefined ? undefined : ''}
      data-record={start === undefined ? undefined : ''}
    >
      {start === undefined ? null : (
        <div className={css.firstLine}>
          {start}
          {end}
        </div>
      )}
      <div className={css.titleLine}>
        <div className={css.titles}>
          {props.mark}
          <Heading level={level}>
            <span title={props.title} tabIndex={-1} data-page-title="">
              {props.title}
            </span>
          </Heading>
          {props.badge}
        </div>
        {start === undefined ? end : null}
      </div>
      {props.description === undefined ? null : (
        <div className={css.description}>{props.description}</div>
      )}
      {said.length === 0 ? null : (
        <p className={css.facts}>
          {said.map((fact, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the facts of a page keep their order
            <span key={index}>{fact}</span>
          ))}
        </p>
      )}
      {props.tabs === undefined ? null : <div className={css.tabs}>{props.tabs}</div>}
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
  if (problem.kind === 'no-access') return <NoAccess compact={compact} page={page} />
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
      description={props.reason ?? 'Ask the person who sent you here, or an administrator.'}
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
