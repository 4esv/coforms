// The frame of a form that somebody fills in and of its review: the header with
// the state of the draft, the columns, and the bar with what comes next.

import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, type RefObject, useEffect, useState } from 'react'
import { to } from '../../lib/addresses.js'
import { useOnline } from '../../lib/live.js'
import { navigate } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { exactTime, STATUS, shortDate } from '../../lib/words.js'
import { ActionDialog, SideSheet } from '../../ui/dialogs.js'
import {
  type AheadStep,
  routeAhead,
  type SectionState,
  type StepItem,
  Steps,
  sectionAnchor,
} from '../../ui/form/index.js'
import { usePageTitle } from '../../ui/page.js'
import { StatusBadge, useNow } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import css from './fill.module.css'
import type { SaveState } from './session.js'
import { discardDraft, type Fill } from './useFill.js'

/** Where the newest change is, always in the same place. */
export function SaveLine({ save }: { readonly save: SaveState }): ReactNode {
  const now = useNow()
  const words =
    save.kind === 'none'
      ? ''
      : save.kind === 'saving'
        ? 'Saving'
        : save.kind === 'device'
          ? 'Saved on this device'
          : save.kind === 'failed'
            ? `Not saved: ${save.problem.message}`
            : `Saved ${shortDate(save.at, now)}`
  return (
    <span
      className={css.save}
      role="status"
      data-save={save.kind}
      title={save.kind === 'saved' ? exactTime(save.at) : words}
    >
      {save.kind === 'failed' ? <Icon icon="error" size="xsm" color="inherit" /> : null}
      <span className="truncate">{words}</span>
    </span>
  )
}

export function Frame(props: {
  readonly fill: Fill
  readonly number: string | undefined
  readonly review?: boolean
  readonly banners?: ReactNode
  readonly start?: ReactNode
  readonly children: ReactNode
  readonly end?: ReactNode
  readonly bar: ReactNode
  readonly scroller?: RefObject<HTMLDivElement | null>
}): ReactNode {
  const { fill, number, review = false } = props
  const { session, now, title, returned } = fill
  const { me } = useSession()
  const phone = usePhone()
  const online = useOnline()
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  usePageTitle(review ? `Review ${title}` : title)
  const discard = returned ? 'Withdraw request' : 'Discard draft'
  return (
    <div className={css.page}>
      <header className={css.header}>
        {phone ? null : (
          <Breadcrumbs variant="supporting">
            {number === undefined ? (
              <BreadcrumbItem href={to.newRequest()}>New request</BreadcrumbItem>
            ) : (
              <BreadcrumbItem href={to.drafts()}>Drafts</BreadcrumbItem>
            )}
            {review ? (
              <BreadcrumbItem href={to.draft(session.instanceId)}>{number ?? title}</BreadcrumbItem>
            ) : (
              <BreadcrumbItem isCurrent>{number ?? title}</BreadcrumbItem>
            )}
            {review ? <BreadcrumbItem isCurrent>Review</BreadcrumbItem> : null}
          </Breadcrumbs>
        )}
        <div className={css.titleLine}>
          <Heading level={1}>{title}</Heading>
          {returned ? <StatusBadge status={STATUS.returned} /> : null}
          <span className={css.headEnd}>
            <SaveLine save={now.save} />
            <MoreMenu
              label="More"
              size="sm"
              alignment="end"
              items={[
                {
                  label: 'Copy link to this form',
                  onClick: () => {
                    void navigator.clipboard
                      .writeText(window.location.origin + to.newRequest(session.slug))
                      .then(() => toast({ body: 'Link copied' }))
                  },
                },
                { type: 'divider' },
                {
                  label: discard,
                  isDisabled: !now.started || !online,
                  onClick: () => setAsking(true),
                },
              ]}
            />
          </span>
        </div>
      </header>
      <div className={css.scroll} ref={props.scroller}>
        {props.banners === undefined ? null : <div className={css.banners}>{props.banners}</div>}
        {review || fill.form.description === undefined ? null : (
          <p className={css.description}>{fill.form.description}</p>
        )}
        <div className={css.columns} data-review={review ? '' : undefined}>
          {props.start === undefined ? null : <div className={css.start}>{props.start}</div>}
          <div className={css.main}>{props.children}</div>
          {props.end === undefined ? null : <aside className={css.end}>{props.end}</aside>}
        </div>
      </div>
      {props.bar}
      <ActionDialog
        open={asking}
        title={returned ? `Withdraw ${number ?? title}` : `Discard the draft of ${title}`}
        description={
          returned
            ? 'The request ends here and nobody decides on it. You can undo this on its page for a time.'
            : 'It leaves your drafts and nobody else sees it.'
        }
        onClose={() => setAsking(false)}
        action={{
          label: discard,
          destructive: true,
          onAction: async () => {
            await session.settle()
            const refused = await discardDraft(
              {
                id: session.instanceId,
                version: session.version,
                reason: returned ? 'Withdrawn by the requester' : 'Draft discarded',
              },
              me.id
            )
            if (refused !== undefined) return refused
            await session.forget()
            navigate(to.drafts())
            toast({ body: returned ? `${number ?? title} was withdrawn` : 'Draft discarded' })
            return undefined
          },
        }}
      />
    </div>
  )
}

/** What the form still needs at the start, the acts at the end. */
export function FormBar(props: {
  readonly note: ReactNode
  readonly children: ReactNode
}): ReactNode {
  return (
    <section className={css.bar} aria-label="Next">
      <div className={css.barNote}>{props.note}</div>
      <div className={css.barActions}>{props.children}</div>
    </section>
  )
}

const stateOf = (
  section: SectionState,
  errors: Readonly<Record<string, string>>
): { readonly look: 'error' | 'done' | 'open'; readonly words: string } => {
  const wrong = section.fields.filter((field) => errors[field.key] !== undefined).length
  if (wrong > 0) return { look: 'error', words: `${wrong} to correct` }
  if (section.missing.length > 0) return { look: 'open', words: `${section.missing.length} left` }
  return section.answered > 0 || section.count === 0
    ? { look: 'done', words: 'Complete' }
    : { look: 'open', words: 'Optional' }
}

/** The sections with where one is and what each still needs. */
export function SectionNav(props: {
  readonly sections: readonly SectionState[]
  readonly errors: Readonly<Record<string, string>>
  readonly scroller: RefObject<HTMLDivElement | null>
  readonly onGo?: () => void
}): ReactNode {
  const { sections, scroller } = props
  const [active, setActive] = useState(sections[0]?.key ?? '')
  const keys = sections.map((section) => section.key).join(' ')
  useEffect(() => {
    const box = scroller.current
    if (box === null) return
    const look = (): void => {
      const top = box.getBoundingClientRect().top + 120
      const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
      const list = keys.split(' ')
      const passed = list.filter(
        (key) =>
          (document.getElementById(sectionAnchor(key))?.getBoundingClientRect().top ?? 1e6) <= top
      )
      setActive((end ? list.at(-1) : (passed.at(-1) ?? list[0])) ?? '')
    }
    look()
    box.addEventListener('scroll', look, { passive: true })
    return () => box.removeEventListener('scroll', look)
  }, [keys, scroller])
  return (
    <nav aria-label="Sections" className={css.nav}>
      <ol>
        {sections.map((section) => {
          const { look, words } = stateOf(section, props.errors)
          return (
            <li key={section.key} data-section-state={look}>
              <a
                href={`#${sectionAnchor(section.key)}`}
                aria-current={active === section.key ? 'location' : undefined}
                onClick={(event) => {
                  event.preventDefault()
                  props.onGo?.()
                  setActive(section.key)
                  document
                    .getElementById(sectionAnchor(section.key))
                    ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                }}
              >
                <span className="truncate">{section.title}</span>
                <span className={css.navState}>
                  {look === 'done' ? (
                    <Icon icon="check" size="xsm" color="inherit" />
                  ) : look === 'error' ? (
                    <Icon icon="error" size="xsm" color="inherit" />
                  ) : null}
                  {look === 'done' ? <span className="sr-only">{words}</span> : words}
                </span>
              </a>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** The sections on a phone: one button that opens them. */
export function SectionButton(props: {
  readonly sections: readonly SectionState[]
  readonly errors: Readonly<Record<string, string>>
  readonly scroller: RefObject<HTMLDivElement | null>
}): ReactNode {
  const [open, setOpen] = useState(false)
  const done = props.sections.filter((section) => section.missing.length === 0).length
  return (
    <>
      <Button
        label={`Sections, ${done} of ${props.sections.length} complete`}
        width="100%"
        onClick={() => setOpen(true)}
        data-sections=""
      />
      <SideSheet open={open} title="Sections" onClose={() => setOpen(false)}>
        <SectionNav {...props} onGo={() => setOpen(false)} />
      </SideSheet>
    </>
  )
}

/** Whom a request goes to, inside a sentence: "your manager", "the Payables team". */
export const goesTo = (who: string): string =>
  who
    .split(', ')
    .map((name) =>
      /^(You|Your manager|A group|The )/.test(name)
        ? name[0]?.toLowerCase() + name.slice(1)
        : name.endsWith(' team')
          ? `the ${name}`
          : name
    )
    .join(', ')

/** The words of the route for the person who asks. */
const mine = (who: string): string =>
  who
    .replaceAll("The starter's manager", 'Your manager')
    .replaceAll('The person who starts it', 'You')

export const aheadItems = (steps: readonly AheadStep[]): readonly StepItem[] =>
  steps.map((step) => ({
    key: step.key,
    title: step.title,
    state: 'next',
    who: mine(step.who),
    ...(step.condition === undefined ? {} : { note: step.condition }),
  }))

export function useAhead(fill: Fill): readonly AheadStep[] {
  const { people } = usePeople()
  const names = Object.fromEntries(people.map((person) => [person.id, person.displayName]))
  return routeAhead(fill.form.definition, fill.now.values, names)
}

export function WhatNext({ fill }: { readonly fill: Fill }): ReactNode {
  const steps = useAhead(fill)
  return (
    <section aria-label="What happens next" className={css.next}>
      <Heading level={2}>What happens next</Heading>
      {steps.length === 0 ? (
        <p className={css.quiet}>The request is complete when you submit it.</p>
      ) : (
        <Steps label="What happens next" steps={aheadItems(steps)} />
      )}
    </section>
  )
}
