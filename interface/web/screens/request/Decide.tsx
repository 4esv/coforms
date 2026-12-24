// The decision of the reader: the bar at the end of the request with the
// outcomes that the read allows, and the dialogs of the ones that need words.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import { groupOf } from '../../../app/format.js'
import type { InstanceView } from '../../../client/client.js'
import type { Problem } from '../../lib/errors.js'
import { useOnline } from '../../lib/live.js'
import { usePeople } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { humanize, outcomeVerb, refuses } from '../../lib/words.js'
import { DecisionBar } from '../../ui/detail.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { usePhone } from '../../ui/table.js'
import css from './request.module.css'
import type { Decision } from './useDecision.js'

const POSITIVE = ['approve', 'accept', 'submit', 'complete', 'done']
/** The positive outcome comes last, as the one primary button. */
function ordered(outcomes: readonly string[]): readonly string[] {
  const positive =
    outcomes.find((outcome) => POSITIVE.includes(outcome)) ??
    outcomes.find((outcome) => !refuses(outcome))
  return positive === undefined
    ? outcomes
    : [...outcomes.filter((outcome) => outcome !== positive), positive]
}

export function Decide(props: {
  readonly view: InstanceView
  readonly decision: Decision
  readonly number: string
  readonly acting: boolean
  readonly problem: Problem | undefined
  /** After a decision stood: what to say, and where the request went. */
  readonly onDone: (outcome: string) => void
}): ReactNode {
  const { view, decision, number, acting, problem } = props
  const { nameOf } = usePeople()
  const online = useOnline()
  const phone = usePhone()
  const [asking, setAsking] = useState<'return' | string | undefined>(undefined)
  const [commenting, setCommenting] = useState(false)
  const [to, setTo] = useState<string | undefined>(undefined)
  const [words, setWords] = useState('')
  const step = humanize(view.status.currentStep ?? '')
  const outcomes = ordered(decision.outcomes)
  const primary = outcomes.at(-1)
  const group = groupOf(view.tracker.find((entry) => entry.key === view.status.currentStep))

  const choose = (outcome: string): void => {
    // A refusal and an outcome that needs words ask for them first.
    if (refuses(outcome) || (decision.needsComment(outcome) && decision.comment.trim() === '')) {
      setWords(decision.comment)
      setAsking(outcome)
      return
    }
    void decision.decide(outcome).then((refused) => refused === undefined && props.onDone(outcome))
  }
  const when = decision.acts && !acting && online
  useShortcut(
    { keys: 'a', label: primary === undefined ? 'Approve' : outcomeVerb(primary) },
    () => {
      if (primary !== undefined) choose(primary)
    },
    { when: when && primary !== undefined }
  )
  useShortcut({ keys: 'r', label: 'Return for changes' }, () => setAsking('return'), {
    when: when && decision.mayReturn,
  })
  const refusal = outcomes.find(refuses)
  useShortcut({ keys: 'x', label: 'Reject' }, () => refusal !== undefined && choose(refusal), {
    when: when && refusal !== undefined,
  })

  if (!decision.acts) {
    if (!decision.mayClaim) return null
    return (
      <DecisionBar note={`${step} is not claimed.`}>
        <Button
          label="Claim"
          variant="primary"
          isLoading={acting}
          data-claim=""
          onClick={() => void decision.claim()}
        />
      </DecisionBar>
    )
  }
  const others = outcomes.slice(0, -1)
  const beside = others.length + (decision.mayReturn ? 1 : 0)
  // A phone has room for the primary button and one beside it; the rest is a menu.
  const inBar = phone
    ? others.slice(0, decision.mayReturn ? 0 : 1)
    : beside > 3
      ? others.slice(0, 1)
      : others
  const inMenu = [
    ...others
      .filter((outcome) => !inBar.includes(outcome))
      .map((outcome) => ({
        label: outcomeVerb(outcome),
        isDisabled: !online,
        onClick: () => choose(outcome),
      })),
    ...(phone && !commenting && decision.comment === ''
      ? [{ label: 'Add comment', onClick: () => setCommenting(true) }]
      : []),
    ...(phone && !decision.holds && decision.mayClaim
      ? [{ label: 'Claim', onClick: () => void decision.claim() }]
      : []),
  ]
  const blocked = online ? {} : { isDisabled: true, tooltip: 'You are offline' }
  const steps = view.previousSteps
  const target = to ?? steps[0]
  const missing = Object.keys(problem?.fields ?? {}).length
  return (
    <>
      <DecisionBar
        note={
          <>
            <strong className={`truncate ${css.turn}`}>{step}</strong>
            <span className="truncate">
              {group === undefined
                ? 'Your decision'
                : `${group.approvals} of ${group.required} approvals`}
            </span>
          </>
        }
        above={
          <>
            {problem === undefined ? null : (
              <div role="alert">
                <Banner
                  status="error"
                  title={
                    missing > 0
                      ? `${missing} ${missing === 1 ? 'field needs' : 'fields need'} an answer`
                      : problem.message
                  }
                />
              </div>
            )}
            {commenting || decision.comment !== '' ? (
              <TextArea
                label="Comment with your decision"
                rows={2}
                value={decision.comment}
                onChange={decision.setComment}
                hasAutoFocus={commenting}
                data-outcome-comment=""
              />
            ) : null}
          </>
        }
      >
        {phone || commenting || decision.comment !== '' ? null : (
          <Button label="Add comment" variant="ghost" onClick={() => setCommenting(true)} />
        )}
        {phone || decision.holds || !decision.mayClaim ? null : (
          <Button
            label="Claim"
            variant="ghost"
            tooltip="Take it now and decide later"
            data-claim=""
            onClick={() => void decision.claim()}
          />
        )}
        {inMenu.length === 0 ? null : <MoreMenu label="More decisions" items={inMenu} />}
        {decision.mayReturn ? (
          <Button
            label="Return for changes"
            data-open="send-back"
            {...blocked}
            onClick={() => {
              setWords(decision.comment)
              setAsking('return')
            }}
          />
        ) : null}
        {inBar.map((outcome) => (
          <Button
            key={outcome}
            label={outcomeVerb(outcome)}
            variant={refuses(outcome) ? 'destructive' : 'secondary'}
            data-outcome={outcome}
            {...blocked}
            onClick={() => choose(outcome)}
          />
        ))}
        {primary === undefined ? null : (
          <Button
            label={outcomeVerb(primary)}
            variant="primary"
            isLoading={acting}
            data-outcome={primary}
            {...blocked}
            onClick={() => choose(primary)}
          />
        )}
      </DecisionBar>
      <ActionDialog
        open={asking === 'return'}
        title={`Return ${number} for changes`}
        onClose={() => setAsking(undefined)}
        action={{
          label: 'Return for changes',
          disabled: words.trim() === '' || target === undefined,
          onAction: async () => {
            const refused = await decision.returnTo(target ?? '', words.trim())
            if (refused === undefined) props.onDone('send_back')
            return refused
          },
        }}
      >
        <RadioList
          label="Return to"
          value={target ?? ''}
          onChange={(value: string) => setTo(value)}
        >
          {steps.map((key) => {
            const holder = view.tracker.find((entry) => entry.key === key)?.holder
            return (
              <RadioListItem
                key={key}
                value={key}
                label={humanize(key)}
                {...(holder === undefined ? {} : { description: nameOf(holder, view.names) })}
              />
            )
          })}
        </RadioList>
        <TextArea
          label="What must change"
          isRequired
          rows={4}
          value={words}
          onChange={setWords}
          data-send-back-comment=""
        />
      </ActionDialog>
      {asking === undefined || asking === 'return' ? null : (
        <ActionDialog
          open
          title={`${outcomeVerb(asking)} ${number}`}
          {...(view.transitions?.[asking]?.end === undefined && !refuses(asking)
            ? {}
            : { description: 'This ends the request.' })}
          onClose={() => setAsking(undefined)}
          action={{
            label: `${outcomeVerb(asking)} request`,
            destructive: refuses(asking),
            disabled: decision.needsComment(asking) && words.trim() === '',
            onAction: async () => {
              const refused = await decision.decide(asking, words)
              if (refused === undefined) props.onDone(asking)
              return refused
            },
          }}
        >
          <TextArea
            label="Reason"
            isRequired={decision.needsComment(asking)}
            rows={4}
            value={words}
            onChange={setWords}
            data-outcome-comment=""
          />
        </ActionDialog>
      )}
    </>
  )
}
