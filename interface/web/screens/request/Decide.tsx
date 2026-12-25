// The decision of the reader: the bar at the end of the request with the
// outcomes that the read allows, and the dialogs of the ones that need words.
// The bar asks its own width what fits, so no button is ever cut.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import { groupOf } from '../../../app/format.js'
import type { InstanceView, TimelineEntry } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { forWhom, isMine } from '../../lib/away.js'
import type { Problem } from '../../lib/errors.js'
import { useOnline } from '../../lib/live.js'
import { approvedWords, type MyPart, partName } from '../../lib/parts.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { count, refuses } from '../../lib/words.js'
import { DecisionBar, useWidth } from '../../ui/detail.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { CommentIcon } from '../../ui/icons.js'
import css from './decide.module.css'
import { focusField } from './FormAnswers.js'
import { outcomeName, stepName } from './names.js'
import { AllPrepared } from './Prepared.js'
import type { Decision } from './useDecision.js'

const POSITIVE = ['approve', 'accept', 'submit', 'complete', 'done']
/** The way out first, then the others; the positive outcome is the one primary button. */
function ordered(outcomes: readonly string[]): {
  readonly refusals: readonly string[]
  readonly others: readonly string[]
  readonly primary: string | undefined
} {
  const primary =
    outcomes.find((outcome) => POSITIVE.includes(outcome)) ??
    outcomes.find((outcome) => !refuses(outcome))
  return {
    refusals: outcomes.filter((outcome) => refuses(outcome) && outcome !== primary),
    others: outcomes.filter((outcome) => !refuses(outcome) && outcome !== primary),
    primary,
  }
}

/** Under this width the outcomes that are not a plain yes, no or return go into a menu. */
const ALL_FIT = 840
/** Under this width the comment and the claim go into the menu too, so the words keep their room. */
const ROOMY = 760
const PHONE = 560

export function Decide(props: {
  readonly view: InstanceView
  readonly row: RequestRow | undefined
  readonly decision: Decision
  readonly number: string
  readonly acting: boolean
  /** Nobody knows yet whom the step names: a claim offered now would turn into the decision under the pointer. */
  readonly waits: boolean
  readonly problem: Problem | undefined
  /** Who finished each step last. */
  readonly acts: ReadonlyMap<string, TimelineEntry>
  /** Who ended the step that the reader had open: "Ann Lee approved this." */
  readonly overtaken: string | undefined
  readonly labelOf: (field: string) => string
  /** The fields stand in another tab of a narrow view. */
  readonly onShowForm: () => void
  /** After a decision stood: the outcome, and the step that the request went back to. */
  readonly onDone: (outcome: string, target?: string) => void
}): ReactNode {
  const { view, row, decision, number, acting, problem } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const online = useOnline()
  const [box, width = 1200] = useWidth()
  const [asking, setAsking] = useState<'return' | string | undefined>(undefined)
  const [commenting, setCommenting] = useState(false)
  const [to, setTo] = useState<string | undefined>(undefined)
  // One text for the bar and its dialogs, so closing one, or losing the task, loses no word.
  const { comment: words, setComment: setWords } = decision
  const { part, parts, needsPart } = decision
  // In parts it can be for two people, so the chosen part says for whom (WF-6, AS-8).
  const inPlaceOf = parts.length === 0 ? view.standsFor : part?.standsFor
  const named = stepName(view, view.status.currentStep ?? '')
  const step = part === undefined ? named : `${named}: ${partName(part)}`
  const { refusals, others, primary } = ordered(decision.outcomes)
  const tracked = view.tracker.find((entry) => entry.key === view.status.currentStep)
  const group = groupOf(tracked)

  const toFirst = (key: string | undefined): void => {
    props.onShowForm()
    if (key !== undefined) requestAnimationFrame(() => focusField(key))
  }
  const choose = (outcome: string): void => {
    if (decision.stops(outcome)) {
      toFirst(decision.open[0]?.key)
      return
    }
    // A refusal and an outcome that needs words ask for them first.
    if (refuses(outcome) || (decision.needsComment(outcome) && decision.comment.trim() === '')) {
      setAsking(outcome)
      return
    }
    void decision.decide(outcome).then((refused) => refused === undefined && props.onDone(outcome))
  }
  const askReturn = (): void => {
    setTo(undefined)
    setAsking('return')
  }
  const when = decision.acts && !acting && online && !needsPart
  useShortcut(
    { keys: 'a', label: primary === undefined ? 'Approve' : outcomeName(view, primary) },
    () => primary !== undefined && choose(primary),
    { when: when && primary !== undefined }
  )
  useShortcut({ keys: 'r', label: 'Return for changes' }, askReturn, {
    when: when && decision.mayReturn,
  })
  const [refusal] = refusals
  useShortcut({ keys: 'x', label: 'Reject' }, () => refusal !== undefined && choose(refusal), {
    when: when && refusal !== undefined,
  })

  if (decision.leftover !== '' && !acting) {
    const holder = view.status.holder
    const left = holder !== undefined && !isMine(view, holder, me.id)
    return (
      <DecisionBar
        note={
          <>
            <strong>
              {props.overtaken ??
                (left
                  ? `${nameOf(holder, view.names)} has this request now.`
                  : 'Somebody else decided this.')}
            </strong>
            <span>Your comment was not sent.</span>
          </>
        }
        above={
          <blockquote className={css.leftover} data-leftover="">
            {decision.leftover}
          </blockquote>
        }
      >
        <Button label="Discard" variant="ghost" onClick={decision.dropLeftover} />
        <Button
          label="Post as a comment"
          tooltip="Only the people who decide on this request read it"
          onClick={() => void decision.postLeftover()}
        />
      </DecisionBar>
    )
  }
  if (!decision.acts) {
    if (!decision.mayClaim || props.waits) return null
    return (
      <DecisionBar note={<strong>{`Nobody has claimed ${step}`}</strong>}>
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

  // Nobody else can take it, so a claim would ask a question that nobody has.
  const alone = row?.assigneeCount === 1
  const phone = width < PHONE
  // "Forward to compliance" and "Return for changes" do not fit beside each other on a phone.
  const long = phone && primary !== undefined && outcomeName(view, primary).length > 14
  const tight = width < ROOMY
  const folds = width < ALL_FIT
  const blocked = !online
    ? { isDisabled: true, tooltip: 'You are offline' }
    : needsPart
      ? { isDisabled: true, tooltip: 'Choose the part that you decide for' }
      : {}
  const stopped = !online || needsPart
  // A phone has room for the primary button and the one beside it.
  const refusalsInBar = phone && decision.mayReturn ? [] : refusals
  const othersInBar = folds
    ? decision.mayReturn || refusals.length > 0
      ? []
      : others.slice(0, 1)
    : others.slice(0, 2)
  const hidden = [
    ...others.filter((outcome) => !othersInBar.includes(outcome)),
    ...refusals.filter((outcome) => !refusalsInBar.includes(outcome)),
  ]
  const writes = commenting || decision.comment !== ''
  const inMenu = [
    ...(long && decision.mayReturn
      ? [{ label: 'Return for changes…', isDisabled: stopped, onClick: askReturn }]
      : []),
    ...hidden.map((outcome) => ({
      label: `${outcomeName(view, outcome)}${decision.needsComment(outcome) || refuses(outcome) ? '…' : ''}`,
      isDisabled: stopped,
      ...(refuses(outcome) ? { variant: 'destructive' as const } : {}),
      onClick: () => choose(outcome),
    })),
    ...(tight && !writes ? [{ label: 'Add comment', onClick: () => setCommenting(true) }] : []),
    ...(!decision.holds && decision.mayClaim && (tight || alone)
      ? [{ label: 'Claim', onClick: () => void decision.claim() }]
      : []),
  ]
  const target = to ?? decision.returnSteps[0]
  const refused = Object.keys(problem?.fields ?? {})
  const wrong = refused.length > 0 ? refused : Object.keys(decision.missing)
  const wanted = wrong.length > 0 ? wrong : decision.open.map((field) => field.key)
  const personAt = (key: string): string | undefined => {
    const id =
      key === view.tracker[0]?.key && row !== undefined
        ? row.starter.id
        : (props.acts.get(key)?.actor ?? view.tracker.find((entry) => entry.key === key)?.holder)
    return id === undefined ? undefined : id === me.id ? 'You' : nameOf(id, view.names)
  }
  /** "For Ruth Okafor. Prepared by Desk helper": what the reader has to know to choose a part. */
  const aboutPart = (one: MyPart): { readonly description?: string } => {
    const agent = decision.preparedOn(one.key)
    const words = [
      ...(one.standsFor === undefined ? [] : [`For ${nameOf(one.standsFor, view.names)}`]),
      ...(agent === undefined ? [] : [`Prepared by ${agent}`]),
    ]
    return words.length === 0 ? {} : { description: words.join('. ') }
  }
  const outcomeButton = (outcome: string): ReactNode => (
    <Button
      key={outcome}
      label={outcomeName(view, outcome)}
      variant="secondary"
      {...(refuses(outcome) ? { className: css.refuse } : {})}
      data-outcome={outcome}
      {...blocked}
      onClick={() => choose(outcome)}
    />
  )
  return (
    <div ref={box}>
      <DecisionBar
        note={
          <>
            {acting && !online ? (
              <strong>Sent when the connection is back</strong>
            ) : (
              <strong
                className="truncate"
                title={step}
                {...(!decision.holds && decision.mayClaim ? { 'data-may-claim': '' } : {})}
              >
                {step}
              </strong>
            )}
            {inPlaceOf === undefined ? null : (
              <span className="truncate" data-stands-for="">
                {`You decide${forWhom(nameOf(inPlaceOf, view.names))}`}
              </span>
            )}
            {wanted.length > 0 ? (
              <button
                type="button"
                className={css.wanted}
                data-wrong={wrong.length > 0 ? '' : undefined}
                data-answers-wanted={wanted.length}
                onClick={() => toFirst(wanted[0])}
              >
                {wrong.length > 0
                  ? `${count(wrong.length, 'answer')} ${wrong.length === 1 ? 'needs' : 'need'} attention`
                  : `${count(wanted.length, 'answer')} required`}
              </button>
            ) : group === undefined ? null : (
              <span>{approvedWords(tracked)}</span>
            )}
          </>
        }
        above={
          <>
            {problem === undefined || refused.length > 0 ? null : (
              <div role="alert">
                <Banner status="error" title={problem.message} />
              </div>
            )}
            {parts.length < 2 ? null : (
              <RadioList
                label="Decide for"
                description="You have more than one part. Each one takes a decision of its own."
                orientation="horizontal"
                value={part?.key ?? ''}
                onChange={decision.choosePart}
                data-decide-for=""
              >
                {parts.map((one) => (
                  <RadioListItem
                    key={one.key}
                    value={one.key}
                    label={partName(one)}
                    {...aboutPart(one)}
                  />
                ))}
              </RadioList>
            )}
            <AllPrepared
              view={view}
              decision={decision}
              labelOf={props.labelOf}
              acting={acting}
              onShow={toFirst}
            />
            {writes ? <DecisionComment decision={decision} focus={commenting} view={view} /> : null}
          </>
        }
      >
        {tight || writes ? null : (
          <IconButton
            label="Add a comment to your decision"
            tooltip="Add a comment to your decision"
            variant="ghost"
            icon={<Icon icon={CommentIcon} size="sm" />}
            data-add-comment=""
            onClick={() => setCommenting(true)}
          />
        )}
        {tight || decision.holds || !decision.mayClaim || alone ? null : (
          <Button
            label="Claim"
            variant="ghost"
            tooltip="Take it now and decide later"
            data-claim=""
            onClick={() => void decision.claim()}
          />
        )}
        {inMenu.length === 0 ? null : (
          <DropdownMenu
            button={{
              label: 'More',
              variant: 'secondary',
              ...(phone
                ? { isIconOnly: true, icon: <Icon icon="moreHorizontal" size="sm" /> }
                : {}),
            }}
            placement="above"
            items={inMenu}
            data-more-decisions=""
          />
        )}
        {refusalsInBar.map(outcomeButton)}
        {decision.mayReturn && !long ? (
          <Button
            label="Return for changes"
            data-open="send-back"
            {...blocked}
            onClick={askReturn}
          />
        ) : null}
        {othersInBar.map(outcomeButton)}
        {primary === undefined ? null : (
          <span className={css.primary}>
            <Button
              label={outcomeName(view, primary)}
              variant="primary"
              isLoading={acting && asking === undefined}
              data-outcome={primary}
              {...blocked}
              onClick={() => choose(primary)}
            />
          </span>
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
            const no = await decision.returnTo(target ?? '', words.trim())
            if (no === undefined) props.onDone('send_back', target)
            return no
          },
        }}
      >
        <RadioList
          label="Return to"
          value={target ?? ''}
          onChange={(value: string) => setTo(value)}
        >
          {decision.returnSteps.map((key) => {
            const person = personAt(key)
            return (
              <RadioListItem
                key={key}
                value={key}
                label={stepName(view, key)}
                {...(person === undefined ? {} : { description: person })}
              />
            )
          })}
        </RadioList>
        {target === undefined ? null : (
          <p className={css.follows} data-follows="">
            {whatFollows(
              personAt(target),
              target === view.tracker[0]?.key,
              decision.returnSteps.indexOf(target) === decision.returnSteps.length - 1
            )}
          </p>
        )}
        <TextArea
          label="What must change"
          description={readBy(view)}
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
          title={titled(outcomeName(view, asking), number)}
          {...(view.transitions?.[asking]?.end === undefined && !refuses(asking)
            ? {}
            : {
                description: `This ends the request. ${personAt(view.tracker[0]?.key ?? '') ?? 'The requester'} is told by email with your reason.`,
              })}
          onClose={() => setAsking(undefined)}
          action={{
            label: `${outcomeName(view, asking)}${refuses(asking) ? ' request' : ''}`,
            destructive: refuses(asking),
            disabled: decision.needsComment(asking) && words.trim() === '',
            onAction: async () => {
              const no = await decision.decide(asking, words)
              if (no === undefined) props.onDone(asking)
              return no
            },
          }}
        >
          <TextArea
            label={
              refuses(asking) ? 'Reason' : asking.includes('condition') ? 'Conditions' : 'Comment'
            }
            isRequired={decision.needsComment(asking)}
            isOptional={!decision.needsComment(asking)}
            description={
              view.transitions?.[asking]?.end === undefined ? readBy(view) : readBy(undefined)
            }
            rows={4}
            hasAutoFocus
            value={words}
            onChange={setWords}
            data-outcome-comment=""
          />
        </ActionDialog>
      )}
    </div>
  )
}

/** "Reject REQ-7", "Approve REQ-7 with conditions". */
function titled(verb: string, number: string): string {
  const [act = verb, ...how] = verb.split(' ')
  return [act, number, ...how].join(' ')
}

/** What happens after a return, for the person who chooses where it goes. */
function whatFollows(person: string | undefined, first: boolean, last: boolean): string {
  const who = person ?? 'The person of that step'
  const verb = person === 'You' ? 'are' : 'is'
  return first
    ? `${who} ${verb} asked to change the request. After that it goes through ${last ? 'your step' : 'all approvals'} again.`
    : `${who} ${verb} asked to decide again. After that it goes through the next steps again.`
}

/** Who reads the words of a decision (ADR 0021). The ones that end a request are for everybody. */
const readBy = (view: InstanceView | undefined): string =>
  view?.commentReaders === 'deciders'
    ? 'Only the people who decide on this step can read this.'
    : 'Everyone on this request can read this.'

function DecisionComment(props: {
  readonly view: InstanceView
  readonly decision: Decision
  readonly focus: boolean
}): ReactNode {
  return (
    <TextArea
      label="Comment with your decision"
      description={readBy(props.view)}
      rows={2}
      value={props.decision.comment}
      onChange={props.decision.setComment}
      hasAutoFocus={props.focus}
      data-outcome-comment=""
    />
  )
}
