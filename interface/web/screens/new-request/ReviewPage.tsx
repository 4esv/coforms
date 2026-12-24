// `/drafts/:id/review`: what will be sent and who gets it next, before it goes
// out. A signature stands here, under everything that it signs.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { type ReactNode, useMemo, useState } from 'react'
import { dryRunFlow } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { useOnline } from '../../lib/live.js'
import { useQuery } from '../../lib/query.js'
import { navigate, type ScreenProps } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import {
  AnswerList,
  answerSections,
  checkForm,
  Field,
  Fields,
  type StepItem,
  Steps,
} from '../../ui/form/index.js'
import { usePhone } from '../../ui/phone.js'
import { type OpenDraft, WithDraft } from './DraftPage.js'
import { Problems, RefusedLine } from './Form.js'
import { aheadItems, FormBar, Frame, goesTo, useAhead } from './Frame.js'
import css from './fill.module.css'
import { type Fill, isSigning, useSubmit } from './useFill.js'
import { useSubmitted } from './useSubmitted.js'

export default function ReviewPage({ params }: ScreenProps): ReactNode {
  return <WithDraft id={params.id ?? ''}>{(draft) => <Review draft={draft} />}</WithDraft>
}

function Review({ draft }: { readonly draft: OpenDraft }): ReactNode {
  const { fill, view } = draft
  const { session, now, state, asks, returned } = fill
  const { sync } = useSession()
  const online = useOnline()
  const phone = usePhone()
  const submitted = useSubmitted(fill, session.instanceId)
  const { submit, running, problem } = useSubmit(fill, submitted)
  const [tried, setTried] = useState(0)
  const steps = useSteps(fill)
  const marks = state.fields.filter((field) => field.control === 'signature')
  const found = useMemo(() => checkForm(state, now.values), [state, now.values])
  const errors = { ...now.errors, ...(tried === 0 ? openOf(found, marks) : found) }

  // What the form still needs. An open signature stands on this page, so Submit asks for it here.
  const open = state.fields.find((field) => openOf(found, marks)[field.key] !== undefined)
  const toForm = (key?: string): void =>
    navigate(`${to.draft(session.instanceId)}${key === undefined ? '' : `#field-${key}`}`)
  const go = async (): Promise<void> => {
    if (open !== undefined) {
      toForm(open.key)
      return
    }
    if (Object.keys(found).length > 0) {
      setTried((value) => value + 1)
      return
    }
    await submit()
    if (Object.keys(session.snapshot().errors).length > 0) setTried((value) => value + 1)
  }
  useShortcut({ keys: 'mod+enter', label: 'Submit the request' }, () => void go())
  const next = (
    <section aria-label="Who gets it next" className={css.next}>
      <Heading level={2}>Who gets it next</Heading>
      {steps.length === 0 ? (
        <p className={css.quiet}>The request is complete when you submit it.</p>
      ) : (
        <Steps label="Who gets it next" steps={steps} />
      )}
    </section>
  )
  return (
    <Frame
      fill={fill}
      number={draft.number}
      review
      banners={
        now.submitWaits ? (
          <Banner
            container="section"
            status="info"
            title="This request is submitted when the connection returns."
          />
        ) : undefined
      }
      end={next}
      bar={
        <FormBar
          note={
            problem !== undefined && Object.keys(problem.fields).length === 0 ? (
              <RefusedLine problem={problem} />
            ) : steps[0] === undefined ? (
              'Nobody decides on it after you.'
            ) : (
              <span>{`Goes to ${goesTo(String(steps[0].who))}`}</span>
            )
          }
        >
          {phone && open !== undefined ? null : (
            <Button label="Back to the form" onClick={() => toForm()} />
          )}
          <Button
            label={returned ? 'Resubmit request' : 'Submit request'}
            variant={open === undefined ? 'primary' : 'secondary'}
            isLoading={running}
            isDisabled={
              open !== undefined || now.submitWaits || (!online && sync.store === undefined)
            }
            data-submit=""
            onClick={() => void go()}
          />
          {open === undefined ? null : (
            <Button
              label={phone ? 'Show missing' : 'Show missing answers'}
              variant="primary"
              data-show-missing=""
              onClick={() => toForm(open.key)}
            />
          )}
        </FormBar>
      }
    >
      <Problems
        state={state}
        errors={errors}
        tried={Math.max(tried, Object.keys(errors).length > 0 ? 1 : 0)}
        onGo={(key) => {
          if (marks.some((field) => field.key === key)) {
            document.getElementById(`field-${key}`)?.scrollIntoView({ block: 'center' })
          } else toForm(key)
        }}
      />
      <AnswerList
        names={view?.names}
        sections={sectionsToShow(asks, now.values, open !== undefined, (key) => (
          <Button
            label="Edit"
            size="sm"
            variant="ghost"
            aria-label={`Edit ${asks.sections.find((section) => section.key === key)?.title || 'the answers'}`}
            onClick={() => {
              const first = asks.sections
                .find((section) => section.key === key)
                ?.fields.find((field) => field.control !== 'static')
              toForm(first?.key)
            }}
          />
        ))}
      />
      {marks.length === 0 ? null : (
        <section className={css.sign} aria-label="Signature">
          <Heading level={2}>{state.sections.find(isSigning)?.title || 'Signature'}</Heading>
          <Fields>
            {[
              ...state.sections
                .filter(isSigning)
                .flatMap((section) => section.fields.filter((field) => field.control === 'static')),
              ...marks,
            ].map((field) => (
              <div key={field.key} id={`field-${field.key}`}>
                <Field
                  field={field}
                  value={now.values[field.key] ?? field.value}
                  error={errors[field.key]}
                  onChange={(value) => session.set(field.key, value)}
                />
              </div>
            ))}
          </Fields>
        </section>
      )}
      <div className={css.phoneNext}>{next}</div>
    </Frame>
  )
}

/** A page of "Not answered" says nothing, so an unfinished form shows the parts that somebody began. */
function sectionsToShow(
  ...[state, values, unfinished, action]: [
    Parameters<typeof answerSections>[0],
    Parameters<typeof answerSections>[1],
    boolean,
    (key: string) => ReactNode,
  ]
): ReturnType<typeof answerSections> {
  const sections = answerSections(state, values, action)
  if (!unfinished) return sections
  const given = (value: unknown): boolean =>
    value !== undefined &&
    value !== null &&
    value !== '' &&
    !(Array.isArray(value) && value.length === 0)
  return sections.filter((section) => section.answers.some((answer) => given(answer.value)))
}

/** Before anybody tries, the review names what is missing in the form and not the open signature. */
const openOf = (
  found: Readonly<Record<string, string>>,
  marks: readonly { readonly key: string }[]
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(found).filter(([key]) => !marks.some((field) => field.key === key))
  )

/**
 * The steps after the submit. Who may run the form without sending it gets the
 * people that the server resolves; everybody else reads whom the form names.
 */
function useSteps(fill: Fill): readonly StepItem[] {
  const { can } = useSession()
  const { nameOf } = usePeople()
  const { form, now } = fill
  const ahead = aheadItems(useAhead(fill))
  const may = ['flow.dryrun', 'flow.edit', 'flow.build'].some((scope) => can(scope, form.slug))
  const data = Object.fromEntries(
    Object.entries(now.values).filter(([, value]) => value !== undefined && value !== null)
  )
  const run = useQuery(
    may ? ['dry-run', form.slug, form.version, JSON.stringify(data)] : null,
    () => dryRunFlow({ version: String(form.version), data }, form.slug)
  ).data
  if (run === undefined) return ahead
  return ahead
    .filter((step) => run.route.active.includes(step.key))
    .map(({ note: _, ...step }) => {
      const people = run.assignees
        .filter((entry) => entry.step === step.key)
        .flatMap((entry) => entry.members)
      return people.length === 0
        ? step
        : {
            ...step,
            who: people
              .slice(0, 3)
              .map((id) => nameOf(id))
              .join(', '),
          }
    })
}
