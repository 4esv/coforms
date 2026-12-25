// The form of a request: the answers by the step that gave them, what the
// reader must fill in, and the steps that are still to come (FM-3, WF-3).

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { type ReactNode, useEffect } from 'react'
import type { InstanceComment, InstanceView, TimelineEntry } from '../../../client/client.js'
import type { Answer } from '../../data/request.js'
import { to } from '../../lib/addresses.js'
import { forWhom } from '../../lib/away.js'
import type { Act } from '../../lib/intents.js'
import { usePeople, useSession } from '../../lib/session.js'
import { count, exactTime, statusOfView } from '../../lib/words.js'
import { Answers, answerWords } from '../../ui/answers.js'
import { Field, Fields } from '../../ui/fields.js'
import { labelledColumns } from '../../ui/form/rows.js'
import { CommentIcon } from '../../ui/icons.js'
import { EmptyState, PageSection } from '../../ui/page.js'
import type { Change } from './history.js'
import { stepName } from './names.js'
import css from './request.module.css'
import type { Decision } from './useDecision.js'

const answered = (value: Answer['value']): boolean =>
  value !== undefined &&
  value !== null &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0)

export function FormAnswers(props: {
  readonly view: InstanceView
  readonly answers: readonly Answer[]
  readonly acts: ReadonlyMap<string, TimelineEntry>
  /** The parts of the request are tabs, and the tab names this one. */
  readonly narrow: boolean
  readonly decision: Decision
  readonly act: Act
  /** What an answer was before the request was returned. */
  readonly earlier: ReadonlyMap<string, Change>
  readonly comments: readonly InstanceComment[]
  readonly onAbout: (field: string) => void
}): ReactNode {
  const { view, answers, decision, act, earlier } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const editable = new Set(decision.fields.map((field) => field.key))
  const errors = { ...decision.missing, ...(act.problem?.fields ?? {}) }
  const about = new Map<string, number>()
  for (const { about: at } of props.comments) {
    if (at?.field !== undefined) about.set(at.field, (about.get(at.field) ?? 0) + 1)
  }
  // The title of the page is this answer already, unless it is the only one there is.
  const others = answers.some(
    ({ key, control, value }) =>
      control !== 'static' && !editable.has(key) && answered(value) && value !== view.subject
  )
  const groups: { readonly step: string | undefined; readonly answers: Answer[] }[] = []
  for (const answer of answers) {
    if (editable.has(answer.key) || (others && answer.value === view.subject)) continue
    const group = groups.find((entry) => entry.step === answer.step)
    if (group === undefined) groups.push({ step: answer.step, answers: [answer] })
    else group.answers.push(answer)
  }
  const failing = Object.keys(errors).join(' ')
  useEffect(() => {
    const [first] = failing.split(' ')
    if (first !== undefined && first !== '') focusField(first)
  }, [failing])

  const end = (answer: Answer): ReactNode => {
    const change = earlier.get(answer.key)
    const said = about.get(answer.key) ?? 0
    return (
      <span className={css.answerEnd}>
        {change === undefined ? null : (
          <Was change={change} control={answer.control} currency={answer.currency} />
        )}
        {said > 0 ? (
          <Button
            label={String(said)}
            aria-label={`${count(said, 'comment')} on ${answer.label}`}
            size="sm"
            variant="ghost"
            icon={<Icon icon={CommentIcon} size="xsm" />}
            data-comments-on={answer.key}
            onClick={() => props.onAbout(answer.key)}
          />
        ) : (
          <span className={css.onHover}>
            <IconButton
              label={`Comment on ${answer.label}`}
              tooltip="Comment on this answer"
              size="sm"
              variant="ghost"
              icon={<Icon icon={CommentIcon} size="xsm" color="secondary" />}
              data-comments-on={answer.key}
              onClick={() => props.onAbout(answer.key)}
            />
          </span>
        )}
      </span>
    )
  }
  const inPlaceOf = (act: TimelineEntry): string =>
    forWhom(act.standsFor === undefined ? undefined : nameOf(act.standsFor, view.names))
  const currencies = new Set(answers.map((answer) => answer.currency).filter(Boolean))
  const only = currencies.size === 1 ? [...currencies][0] : undefined
  const entries = (list: readonly Answer[], title?: string) =>
    list.map((answer) => ({
      ...answer,
      // "Line items" over a table of line items stands there once.
      titled: answer.control === 'repeating' && labelledColumns(answer).title === title,
      // The rows of a table are in the one currency that the form uses.
      currency: answer.currency ?? (answer.control === 'repeating' ? only : undefined),
      end: answer.control === 'static' ? null : end(answer),
    }))

  if (view.status.state === 'draft') {
    const back = statusOfView(view).key === 'returned'
    const mine = view.status.holder === undefined || view.status.holder === me.id
    return (
      <PageSection
        title={back ? (mine ? 'Returned to you' : 'Returned for changes') : 'Draft'}
        note={
          mine
            ? 'Only you can see it until you submit it.'
            : back
              ? 'It goes on when the requester changes it and submits it again.'
              : 'Only the requester can see it until it is submitted.'
        }
        actions={
          mine ? (
            <Button
              label={back ? 'Change and submit again' : 'Continue'}
              variant="primary"
              href={to.draft(view.instanceId)}
              data-continue=""
            />
          ) : null
        }
      >
        <Answers answers={entries(answers)} names={view.names} />
      </PageSection>
    )
  }
  const current = view.tracker.findIndex((entry) => entry.key === view.status.currentStep)
  const coming =
    current === -1
      ? []
      : view.tracker
          .slice(current + 1)
          .filter((entry) => entry.state === 'not-reached' && entry.notNeeded !== true)
  // A step that nobody reached, or that ended without answers, has nothing to read.
  const read = groups.filter(
    (group) =>
      group.step === undefined ||
      group.step === view.tracker[0]?.key ||
      group.answers.some((answer) => answered(answer.value))
  )
  return (
    <>
      {read.length > 0 || decision.fields.length > 0 ? null : (
        <EmptyState
          compact
          title="No answers to show"
          description="The form does not share its answers with you at this step."
        />
      )}
      {read.map((group) => {
        const act = group.step === undefined ? undefined : props.acts.get(group.step)
        return (
          <PageSection
            key={group.step ?? 'form'}
            isTitleHidden={
              props.narrow && (group.step === undefined || group.step === view.tracker[0]?.key)
            }
            title={group.step === undefined ? 'Request' : stepName(view, group.step)}
            note={
              act === undefined
                ? undefined
                : [
                    act.actor === undefined
                      ? ''
                      : act.actor === me.id
                        ? `You${inPlaceOf(act)}`
                        : `${nameOf(act.actor, view.names)}${inPlaceOf(act)}`,
                    exactTime(act.at),
                  ]
                    .filter(Boolean)
                    .join(', ')
            }
          >
            {partsOf(group.answers).map((part) => (
              <div key={part.name ?? ''} className={css.part}>
                {part.name === undefined ? null : <h3>{part.name}</h3>}
                <Answers answers={entries(part.answers, part.name)} names={view.names} />
              </div>
            ))}
          </PageSection>
        )
      })}
      {decision.fields.length === 0 ? null : (
        <PageSection
          title={`Your step: ${stepName(view, view.status.currentStep ?? '')}`}
          note="Saved with your decision"
          id="your-step"
        >
          <div className={css.form}>
            <Fields>
              {decision.fields.map((field) => (
                <Field
                  key={field.key}
                  field={field}
                  value={decision.values[field.key]}
                  onChange={(value) => decision.set(field.key, value)}
                  error={errors[field.key]}
                />
              ))}
            </Fields>
          </div>
        </PageSection>
      )}
      {coming.length === 0 ? null : (
        <p className={css.coming}>
          {`Next: ${coming.map((entry) => stepName(view, entry.key)).join(', ')}`}
        </p>
      )}
    </>
  )
}

/** The answers of a step by the parts of its form. One part alone needs no title. */
function partsOf(
  answers: readonly Answer[]
): readonly { readonly name: string | undefined; readonly answers: readonly Answer[] }[] {
  const shown = answers.filter((answer) => answer.control !== 'static')
  const names = [...new Set(shown.map((answer) => answer.section))]
  if (names.length < 2) return [{ name: undefined, answers: shown }]
  return names.map((name) => ({ name, answers: shown.filter((one) => one.section === name) }))
}

/** Bring a field into view and put the focus on its control. */
export function focusField(key: string): void {
  const row = document.querySelector<HTMLElement>(`[data-field-row="${CSS.escape(key)}"]`)
  const control = row?.querySelector<HTMLElement>('input, textarea, button, [tabindex="0"]')
  control?.scrollIntoView({ block: 'center' })
  control?.focus({ preventScroll: true })
}

/** "Changed", with what it was: beside a short answer, in the history for a long one. */
function Was({
  change,
  control,
  currency,
}: {
  readonly change: Change
  readonly control: Answer['control']
  readonly currency: string | undefined
}): ReactNode {
  const before = answerWords(change.before, control, currency)
  const long = before.length > 40 || control === 'repeating' || control === 'signature'
  return (
    <span className={css.was} data-changed={change.key} {...(long ? { title: before } : {})}>
      {before === '' ? 'Added' : long ? 'Changed' : `Changed from ${before}`}
    </span>
  )
}
