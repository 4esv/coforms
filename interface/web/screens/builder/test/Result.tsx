// DR-1, DR-3, DR-4, S05, S08, S12: what a test run answered. The route comes
// first, with who gets each step and why; each decision can be tried where it
// is made, and the emails and the clock follow the step that is open.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { stepName, wordsOf } from '../../../../app/builder/edits.js'
import type { BuilderModel, BuilderStep } from '../../../../app/builder/model.js'
import { nameOfPart, partOf } from '../../../../app/builder/parts.js'
import type { DryRunCall, DryRunResult } from '../../../../client/client.js'
import { list } from '../../../lib/conditions.js'
import { conditionWords, count, exactTime, outcomePast, outcomeVerb } from '../../../lib/words.js'
import { type StepItem, Steps } from '../../../ui/form/index.js'
import { InsetFrame } from '../../../ui/inset.js'
import { PageSection } from '../../../ui/page.js'
import { useBuilder } from '../state/builder.js'
import {
  decisionWords,
  inside,
  type LabelledFields,
  labelOfOutcome,
  resultWords,
  skipWords,
  timeWords,
  whoWords,
} from '../workflow/facts.js'
import { useWorkflowPeople } from '../workflow/people.js'
import { type Choice, choicesAt, routeChange, stepsOfRun, type Tried, walkOf } from './run.js'
import css from './test.module.css'

const MAIL: Readonly<Record<string, string>> = {
  'send-assignment': 'New assignment',
  'send-reminder': 'Reminder',
  'send-escalation': 'Overdue',
}
const TIMER: Readonly<Record<string, string>> = {
  reminder: 'Reminder',
  escalation: 'Due time passes',
}

export function Result(props: {
  readonly result: DryRunResult
  readonly before: DryRunResult | undefined
  readonly model: BuilderModel
  readonly fields: LabelledFields
  /** How far the clock was moved, in minutes. */
  readonly later: number
  readonly busy: boolean
}): ReactNode {
  const { result, model, fields } = props
  const { nameOf } = useBuilder()
  const { words: targetWords } = useWorkflowPeople(useBuilder())
  const [tried, setTried] = useState<readonly Tried[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another run starts another walk
  useEffect(() => setTried([]), [result])
  const walk = useMemo(() => walkOf(model, result, tried), [model, result, tried])
  const first = model.steps[0]?.key
  const partTitle = (step: string, key: string): string => {
    const of = model.steps.find((entry) => entry.key === step)
    const part = of === undefined ? undefined : partOf(of, key)
    return part === undefined ? wordsOf(key) : nameOfPart(part)
  }
  const nameOfStep = (key: string): string => {
    const step = model.steps.find((entry) => entry.key === key)
    return step === undefined ? wordsOf(key) : stepName(step)
  }
  const membersOf = (key: string): readonly string[] => [
    ...new Set(
      result.assignees.filter((entry) => entry.step === key).flatMap((entry) => entry.members)
    ),
  ]
  const skipped = new Map(result.route.skipped.map((entry) => [entry.step, entry.condition]))
  const go = (step: string, choice: Choice, back?: string): void =>
    setTried((held) => [
      ...held,
      { step, outcome: choice.outcome, ...(back === undefined ? {} : { back }) },
    ])

  const items = stepsOfRun(model, result).map((key): StepItem => {
    const index = model.steps.findIndex((entry) => entry.key === key)
    const step = model.steps[index]
    const title = nameOfStep(key)
    const condition = skipped.get(key)
    const isSkipped = skipped.has(key) && walk.current !== key && !walk.decided.has(key)
    if (step === undefined || isSkipped) {
      return {
        key,
        title,
        state: 'skipped',
        words: 'Skipped',
        note:
          condition === undefined
            ? 'Its condition holds'
            : `Because ${skipWords(step ?? (model.steps[0] as BuilderStep), fields) ?? conditionWords(condition, fields)}`,
      }
    }
    if (key === first) {
      const open = walk.current === key
      return {
        key,
        title,
        state: open ? 'returned' : 'done',
        words: open ? 'Returned for changes' : 'Submitted',
        who: nameOf(result.actor),
        ...(open
          ? {
              note: (
                <span className={css.choices}>
                  <Button
                    label="Submit again"
                    size="sm"
                    onClick={() => setTried((held) => [...held, { step: key, outcome: 'submit' }])}
                  />
                </span>
              ),
            }
          : {}),
      }
    }
    const members = membersOf(key)
    const completion = result.completions?.find((entry) => entry.step === key)
    const decision = walk.decided.get(key)
    const names =
      list(
        members.slice(0, 4).map((id) => inside(nameOf(id))),
        'or'
      ) + (members.length > 4 ? ` or ${members.length - 4} more` : '')
    const reason = whoWords(step, index, targetWords)
    const nobody = members.length === 0 && !skipped.has(key)
    const divided = completion?.parts !== undefined
    const facts = (
      <span key="facts" className={css.facts}>
        {(completion?.parts ?? []).map((part) => (
          <span key={part.key} data-test-part={part.key}>
            {partResult(step, part, fields, nameOf)}
          </span>
        ))}
        {divided ? null : nobody ? (
          <span className={css.nobody}>
            Nobody matches {reason}, so it would wait for an administrator.
          </span>
        ) : reason === names || members.length === 0 ? null : (
          <span>Because the step goes to: {reason}</span>
        )}
        {(result.away ?? [])
          .filter((one) => one.step === key)
          .map((one) => (
            <span key={`${one.person} ${one.part ?? ''}`} data-test-away={one.person}>
              {`${one.part === undefined ? '' : `${partTitle(key, one.part)}: `}${nameOf(one.person)} is away until ${exactTime(one.until)}. ${
                one.acts
                  ? `${nameOf(one.standIn)} stands in.`
                  : `${nameOf(one.standIn)} stands in but cannot decide this request.`
              }`}
            </span>
          ))}
        <span>
          {completion === undefined || divided
            ? decisionWords(step)
            : `${count(completion.required, 'approval')} of ${completion.deciders.length} needed`}
          {timeWords(step) === undefined ? '' : `. ${timeWords(step)}`}
        </span>
      </span>
    )
    return {
      key,
      title,
      state: walk.current === key ? 'current' : decision !== undefined ? 'done' : 'next',
      ...(walk.current === key
        ? { words: 'Open now' }
        : decision === undefined
          ? {}
          : { words: outcomePast(decision) }),
      who: members.length === 0 ? (nobody ? 'No assignee' : reason) : divided ? reason : names,
      note:
        walk.current === key ? (
          <span className={css.stacked}>
            {facts}
            <Choices
              step={step}
              choices={choicesAt(model, result, key)}
              nameOfStep={nameOfStep}
              onChoose={(choice, back) => go(key, choice, back)}
            />
          </span>
        ) : (
          facts
        ),
    }
  })

  const change = routeChange(props.before, result)
  const steps = result.route.active.length - 1
  const ended =
    walk.end === undefined ? undefined : walk.end === 'done' ? 'Completed' : resultWords(walk.end)
  const open = walk.current
  // The server answers the emails of the first step; a later one tells its assignees the same way.
  const mails =
    open === result.next
      ? result.intents.map((intent, index) => ({
          key: `${intent.operation} ${index}`,
          kind: MAIL[intent.operation] ?? wordsOf(intent.operation),
          to: typeof intent.payload.to === 'string' ? nameOf(intent.payload.to) : 'Nobody',
        }))
      : open === undefined || open === first
        ? []
        : membersOf(open).map((id) => ({
            key: id,
            kind: MAIL['send-assignment'] ?? '',
            to: nameOf(id),
          }))
  return (
    <div className={css.result} aria-busy={props.busy} data-test-result={result.version}>
      <p className={css.summary} data-test-summary="">
        <strong>
          {result.next === undefined
            ? 'The request is completed as soon as it is submitted.'
            : `The request goes through ${count(steps, 'step')} and starts with ${nameOfStep(result.next)}.`}
        </strong>{' '}
        {result.version === 'draft' ? 'Draft' : `Version ${result.version}`}, submitted by{' '}
        {inside(nameOf(result.actor))} at {exactTime(result.now)}.
      </p>
      {change === undefined ? null : (
        <p className={css.change} data-test-change="">
          Compared with the test before:{' '}
          {list([
            ...(change.added.length > 0
              ? [`also goes through ${list(change.added.map(nameOfStep))}`]
              : []),
            ...(change.gone.length > 0
              ? [`no longer goes through ${list(change.gone.map(nameOfStep))}`]
              : []),
          ])}
          .
        </p>
      )}
      <PageSection
        title="Route"
        note="Choose an outcome to see where it leads."
        {...(tried.length === 0
          ? {}
          : {
              actions: (
                <>
                  <Button
                    label="Back one step"
                    size="sm"
                    variant="ghost"
                    onClick={() => setTried((held) => held.slice(0, -1))}
                  />
                  <Button
                    label="Start again"
                    size="sm"
                    variant="ghost"
                    onClick={() => setTried([])}
                  />
                </>
              ),
            })}
      >
        <Steps label="Route of the test" steps={items} />
        {ended === undefined ? null : (
          <div role="status" data-test-end={walk.end}>
            <Banner
              status={walk.end === 'done' ? 'success' : 'info'}
              title={
                walk.end === 'done' ? 'The request is completed.' : `The request ends as ${ended}.`
              }
            />
          </div>
        )}
      </PageSection>
      <PageSection
        title="Emails"
        note={open === undefined || open === first ? undefined : `When ${nameOfStep(open)} opens`}
      >
        {mails.length === 0 ? (
          <p className={css.quiet}>
            {open === undefined
              ? 'The requester hears how it ended.'
              : open === first
                ? 'The requester hears that it came back.'
                : 'None.'}
          </p>
        ) : (
          <InsetFrame>
            <table>
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">To</th>
                </tr>
              </thead>
              <tbody>
                {mails.map((mail) => (
                  <tr key={mail.key}>
                    <td>{mail.kind}</td>
                    <td>{mail.to}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </InsetFrame>
        )}
      </PageSection>
      <PageSection
        title="Reminders and due time"
        note={
          props.later === 0
            ? 'Move the clock to see what goes out.'
            : `Clock at ${exactTime(result.now + props.later * 60_000)}`
        }
      >
        {open !== result.next ? (
          <p className={css.quiet}>
            {open === undefined
              ? 'Nothing goes out after the end.'
              : (timeWords(
                  model.steps.find((entry) => entry.key === open) ?? (model.steps[0] as never)
                ) ?? 'This step has no due time and no reminder.')}
          </p>
        ) : result.timers.length === 0 ? (
          <p className={css.quiet}>This step has no due time and no reminder.</p>
        ) : (
          <InsetFrame>
            <table>
              <thead>
                <tr>
                  <th scope="col">What</th>
                  <th scope="col">When</th>
                  <th scope="col">On the clock of the test</th>
                </tr>
              </thead>
              <tbody>
                {result.timers.map((timer) => (
                  <tr
                    key={`${timer.part ?? ''} ${timer.kind} ${timer.fireAt}`}
                    data-fired={timer.fired}
                  >
                    <td>
                      {TIMER[timer.kind] ?? wordsOf(timer.kind)}
                      {timer.part === undefined ? '' : ` of ${partTitle(timer.step, timer.part)}`}
                    </td>
                    <td>{exactTime(timer.fireAt)}</td>
                    <td>{timer.fired ? 'Sent' : 'Not sent'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </InsetFrame>
        )}
      </PageSection>
      {result.reads.length + result.writes.length === 0 ? null : (
        <PageSection title="Connection calls">
          <InsetFrame>
            <table>
              <thead>
                <tr>
                  <th scope="col">Call</th>
                  <th scope="col">Step</th>
                  <th scope="col">In this test</th>
                </tr>
              </thead>
              <tbody>
                {result.reads.map((call) => (
                  <CallRow
                    key={`${call.step} ${call.operation}`}
                    call={call}
                    step={nameOfStep(call.step)}
                    said={`Read: ${call.outcome ?? 'no answer'}`}
                  />
                ))}
                {result.writes.map((call) => (
                  <CallRow
                    key={`${call.step} ${call.operation}`}
                    call={call}
                    step={nameOfStep(call.step)}
                    said={`Not sent${call.outcomes === undefined ? '' : `, would be sent on ${list(call.outcomes.map(outcomeVerb), 'or')}`}`}
                  />
                ))}
              </tbody>
            </table>
          </InsetFrame>
        </PageSection>
      )}
    </div>
  )
}

type DryRunPart = NonNullable<NonNullable<DryRunResult['completions']>[number]['parts']>[number]

/** One part of the step in the test (S20): who decides, or why it is not needed. */
function partResult(
  step: BuilderStep,
  part: DryRunPart,
  fields: LabelledFields,
  nameOf: (id: string) => string
): string {
  const held = partOf(step, part.key)
  const name = held === undefined ? wordsOf(part.key) : nameOfPart(held)
  if (part.condition !== undefined) {
    return `${name}: not needed, because ${conditionWords(part.condition, fields)}`
  }
  const people = part.deciders.map((id) => inside(nameOf(id)))
  const who = people.length === 0 ? 'nobody' : list(people, part.required > 1 ? 'and' : 'or')
  const needed = part.required > 1 ? `, ${count(part.required, 'approval')} needed` : ''
  return part.unroutable
    ? `${name}: ${who}${needed}. That is too few, so the part would wait for an administrator.`
    : `${name}: ${who}${needed}`
}

function CallRow(props: {
  readonly call: DryRunCall
  readonly step: string
  readonly said: string
}): ReactNode {
  return (
    <tr>
      <td>{props.call.operation.replace(/^connector:/, '')}</td>
      <td>{props.step}</td>
      <td>{props.said}</td>
    </tr>
  )
}

/** The outcomes of the open step: a press is a decision of the test. */
function Choices(props: {
  readonly step: BuilderStep
  readonly choices: readonly Choice[]
  readonly nameOfStep: (key: string) => string
  readonly onChoose: (choice: Choice, back?: string) => void
}): ReactNode {
  return (
    <span className={css.choices}>
      {props.choices.map((choice) => {
        const label = labelOfOutcome(props.step, choice.outcome)
        if (choice.earlier.length > 1) {
          return (
            <DropdownMenu key={choice.outcome} button={{ label, size: 'sm' }} menuWidth={220}>
              {choice.earlier.map((key) => (
                <DropdownMenuItem
                  key={key}
                  label={`To ${props.nameOfStep(key)}`}
                  onClick={() => props.onChoose(choice, key)}
                />
              ))}
            </DropdownMenu>
          )
        }
        const leads =
          choice.end === undefined
            ? `Leads to ${props.nameOfStep(choice.to ?? '')}`
            : choice.end === 'done'
              ? 'Completes the request'
              : `Ends the request as ${resultWords(choice.end)}`
        return (
          <Button
            key={choice.outcome}
            label={label}
            size="sm"
            tooltip={choice.comment ? `${leads}, with a comment` : leads}
            data-try={choice.outcome}
            onClick={() => props.onChoose(choice, choice.earlier[0])}
          />
        )
      })}
    </span>
  )
}
