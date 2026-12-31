// The form of a request: its sections, what each still needs, and what happens
// next. It checks the form of an answer when the focus leaves it, and asks for
// the missing ones only when somebody wants to go on.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { InstanceView } from '../../../client/client.js'
import { readComments } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { useOnline } from '../../lib/live.js'
import { useQuery } from '../../lib/query.js'
import { navigate } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { count, exactTime, humanize } from '../../lib/words.js'
import { FilesOf, FormSections, type FormState, focusField, labelOf } from '../../ui/form/index.js'
import { commitTyped } from '../../ui/form/typed.js'
import { CommentIcon } from '../../ui/icons.js'
import { FormBar, Frame, SectionButton, SectionNav, WhatNext } from './Frame.js'
import css from './fill.module.css'
import { closeTo, type Fill, reboundOf, useSubmit } from './useFill.js'

/** So many stand in the summary; each field says its own, and the bar leads to the first. */
const FIRST = 3

/** The answers that stop a request, each a way to its field. */
export function Problems(props: {
  readonly state: FormState
  readonly errors: Readonly<Record<string, string>>
  readonly onGo: (key: string) => void
  /** Fields that hold something which is no answer yet: their words say what, not that they are empty. */
  readonly unfinished?: Readonly<Record<string, unknown>>
  /** Rises each time somebody tried, so the list takes the focus again. */
  readonly tried: number
}): ReactNode {
  const { state, errors, tried, unfinished = {} } = props
  const empty = (key: string): boolean =>
    state.missing.includes(key) && unfinished[key] === undefined
  const box = useRef<HTMLDivElement>(null)
  const [all, setAll] = useState(false)
  const wrong = state.fields.filter((field) => errors[field.key] !== undefined)
  useEffect(() => {
    if (tried === 0) return
    box.current?.scrollIntoView({ block: 'start' })
    box.current?.focus({ preventScroll: true })
  }, [tried])
  if (wrong.length === 0 || tried === 0) return null
  return (
    <div ref={box} tabIndex={-1} role="alert" className={css.problems} data-problems={wrong.length}>
      <strong>
        {wrong.every((field) => empty(field.key))
          ? `${count(wrong.length, 'answer is', 'answers are')} missing`
          : `${count(wrong.length, 'answer needs', 'answers need')} attention`}
      </strong>
      <ul className={css.links}>
        {(all ? wrong : wrong.slice(0, FIRST)).map((field) => (
          <li key={field.key}>
            <Link
              href={`#field-${field.key}`}
              onClick={(event) => {
                event.preventDefault()
                props.onGo(field.key)
              }}
            >
              {labelOf(field)}
            </Link>
            {empty(field.key) ? null : `: ${errors[field.key]}`}
          </li>
        ))}
      </ul>
      {all || wrong.length <= FIRST ? null : (
        <Button
          label={`Show all ${wrong.length}`}
          size="sm"
          variant="ghost"
          onClick={() => setAll(true)}
        />
      )}
    </div>
  )
}

/** What the reader must know before the first question. */
function DraftBanners(props: {
  readonly fill: Fill
  readonly view: InstanceView | undefined
}): ReactNode {
  const { fill, view } = props
  const { session, now, state } = fill
  const { nameOf } = usePeople()
  const banners: ReactNode[] = []
  const step = view?.tracker.find((entry) => entry.key === view.status.currentStep)
  const labels = (keys: readonly string[]): string =>
    keys
      .map((key) => {
        const field = state.fields.find((entry) => entry.key === key)
        return field === undefined ? humanize(key) : labelOf(field)
      })
      .join(', ')
  if (now.submitWaits) {
    banners.push(
      <Banner
        key="waits"
        container="section"
        status="info"
        title="This request is submitted when the connection returns."
      />
    )
  }
  if (now.elsewhere !== undefined) {
    banners.push(
      <Banner
        key="elsewhere"
        container="section"
        status="warning"
        title="This draft was changed in another tab or on another device"
        description={`Changed there: ${labels(Object.keys(now.elsewhere))}. Your own answers stay until you take the new ones.`}
        endContent={
          <Button label="Show the new version" size="sm" onClick={() => session.takeElsewhere()} />
        }
      />
    )
  }
  if (step?.comment !== undefined) {
    const note = view?.notes.findLast((entry) => entry.step === step.key)
    banners.push(
      <Banner
        key="returned"
        container="section"
        status="warning"
        data-returned=""
        title={`Returned${note === undefined ? '' : ` by ${nameOf(note.actor, view?.names)}`}${
          step.startAt === undefined ? '' : ` on ${exactTime(step.startAt)}`
        }`}
        description={step.comment}
      />
    )
  }
  const rebound = reboundOf(view)
  if (rebound !== undefined) {
    const wrong = rebound.misfits.map((misfit) => misfit.key)
    const parts = [
      wrong.length === 0
        ? ''
        : `${count(wrong.length, 'answer no longer fits', 'answers no longer fit')}: ${labels(wrong)}.`,
      rebound.newRequired.length === 0
        ? ''
        : `${count(rebound.newRequired.length, 'new question needs', 'new questions need')} an answer: ${labels(rebound.newRequired)}.`,
    ].filter(Boolean)
    const first = [...wrong, ...rebound.newRequired][0]
    banners.push(
      <Banner
        key="version"
        container="section"
        status="info"
        title="This form has a new version"
        {...(parts.length === 0 ? {} : { description: parts.join(' ') })}
        {...(first === undefined
          ? {}
          : {
              endContent: (
                <Button label="Go to the question" size="sm" onClick={() => focusField(first)} />
              ),
            })}
      />
    )
  }
  return banners.length === 0 ? null : banners
}

export function FormOfDraft(props: {
  readonly fill: Fill
  readonly number: string | undefined
  readonly view: InstanceView | undefined
  readonly banners?: ReactNode
  /** After a short form went out. */
  readonly onSubmitted: () => void
}): ReactNode {
  const { fill, view } = props
  const { session, now, asks, returned } = fill
  const { sync } = useSession()
  const online = useOnline()
  const scroller = useRef<HTMLDivElement>(null)
  const [tried, setTried] = useState(0)
  const { submit, running, problem } = useSubmit(fill, props.onSubmitted)
  const talk = useQuery(
    view === undefined ? null : ['request', session.instanceId, 'comments'],
    () => readComments(session.instanceId)
  ).data
  const { nameOf } = usePeople()

  // The review sends the reader back to one field: #field-total.
  useEffect(() => {
    const wanted = /^#field-(.+)$/.exec(window.location.hash)?.[1]
    if (wanted === undefined) return
    requestAnimationFrame(() => focusField(decodeURIComponent(wanted)))
  }, [])

  const next = async (): Promise<void> => {
    if (!fill.check()) {
      setTried((value) => value + 1)
      return
    }
    if (!fill.reviewed) {
      await submit()
      return
    }
    await session.begin()
    navigate(to.review(session.instanceId))
  }
  // An amount that is still being typed belongs to the request, so the form reads itself after it.
  const latest = useRef(next)
  latest.current = next
  const go = (): void => {
    commitTyped()
    requestAnimationFrame(() => void latest.current())
  }
  useShortcut(
    { keys: 'mod+enter', label: fill.reviewed ? 'Review the request' : 'Submit the request' },
    go
  )
  const { missing } = asks
  const wrong = Object.keys(now.errors).filter((key) => !missing.includes(key)).length
  const long = asks.sections.length > 2
  const verb = returned ? 'resubmit' : 'submit'
  const banners = (
    <>
      <DraftBanners fill={fill} view={view} />
      {props.banners}
    </>
  )
  return (
    <Frame
      fill={fill}
      number={props.number}
      scroller={scroller}
      banners={banners}
      {...(long
        ? {
            start: <SectionNav sections={asks.sections} errors={now.errors} scroller={scroller} />,
          }
        : {})}
      end={<WhatNext fill={fill} />}
      bar={
        <FormBar
          note={
            <>
              {problem === undefined || Object.keys(problem.fields).length > 0 ? null : (
                <RefusedLine problem={problem} />
              )}
              {missing.length === 0 ? (
                wrong > 0 ? (
                  `${count(wrong, 'answer')} to correct`
                ) : (
                  'All required answers are given'
                )
              ) : (
                <Button
                  label={`${count(missing.length, 'required answer')} left`}
                  variant="ghost"
                  size="sm"
                  tooltip="Go to the first one"
                  data-missing={missing.length}
                  onClick={() => focusField(missing[0] ?? '')}
                />
              )}
            </>
          }
        >
          <Button
            label="Save and close"
            data-start=""
            isDisabled={!now.started && !session.loose && now.save.kind === 'none'}
            onClick={() => {
              commitTyped()
              void closeTo(session)
            }}
          />
          <Button
            label={
              fill.reviewed
                ? `Review and ${verb}`
                : returned
                  ? 'Resubmit request'
                  : 'Submit request'
            }
            variant="primary"
            isLoading={running}
            isDisabled={now.submitWaits || (!online && sync.store === undefined)}
            data-submit=""
            onClick={go}
          />
        </FormBar>
      }
    >
      <Problems
        state={asks}
        errors={now.errors}
        unfinished={now.unfinished}
        onGo={focusField}
        tried={tried}
      />
      {long ? (
        <div className={css.sectionButton}>
          <SectionButton sections={asks.sections} errors={now.errors} scroller={scroller} />
        </div>
      ) : null}
      <FilesOf instanceId={session.instanceId} ready={session.ensure} onUpload={session.hold}>
        <FormSections
          state={asks}
          values={now.values}
          errors={now.errors}
          names={view?.names}
          saved={savedOf(now.save.kind, asks)}
          onChange={(key, value) => session.set(key, value)}
          onLeave={fill.leave}
          onUnreadable={(key, is) => session.hold(key, is ? 'unreadable' : undefined)}
          under={(key) => {
            const about = talk?.comments.filter((comment) => comment.about?.field === key) ?? []
            return about.length === 0
              ? null
              : about.map((comment) => (
                  <div key={comment.id} className={css.about} data-comment-about={key}>
                    <Icon icon={CommentIcon} size="sm" color="inherit" />
                    <p>{`${nameOf(comment.actor, talk?.names)}: ${comment.text}`}</p>
                  </div>
                ))
          }}
        />
      </FilesOf>
    </Frame>
  )
}

export function RefusedLine({ problem }: { readonly problem: Problem }): ReactNode {
  return (
    <span role="alert" className={css.refused}>
      {problem.message}
    </span>
  )
}

/** One state for the whole draft, on each field for who listens to one. */
function savedOf(
  kind: string,
  state: FormState
): Readonly<Record<string, 'saved' | 'synced' | undefined>> {
  const saved = kind === 'device' ? 'saved' : kind === 'saved' ? 'synced' : undefined
  return Object.fromEntries(state.fields.map((field) => [field.key, saved]))
}
