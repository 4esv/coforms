// What an agent prepared for the reader (S19, AG-4): the outcome that it
// proposes, the words, and the answers that it rests on. It stands over the
// buttons of the decision and looks like none of them: a dashed frame, the mark
// of an agent, and a verb of proposing. Nothing here decides (A4, I16).

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useState } from 'react'
import type { Control, JsonValue } from '../../../app/form.js'
import type { InstanceView, PreparedDecision } from '../../../client/client.js'
import { list } from '../../lib/conditions.js'
import type { Problem } from '../../lib/errors.js'
import { type PartLike, partName } from '../../lib/parts.js'
import { usePeople, useSession } from '../../lib/session.js'
import { answerWords } from '../../ui/answers.js'
import { AgentIcon } from '../../ui/icons.js'
import { usePhone } from '../../ui/phone.js'
import { When } from '../../ui/status.js'
import { outcomeName } from './names.js'
import css from './prepared.module.css'
import type { Decision } from './useDecision.js'

interface Shared {
  readonly view: InstanceView
  readonly decision: Decision
  readonly labelOf: (field: string) => string
  readonly acting: boolean
  /** Bring an answer into view. */
  readonly onShow: (field: string) => void
}

/** The one for the reader stands alone, so the request keeps its room. The others open on demand. */
export function AllPrepared(props: Shared): ReactNode {
  const { me } = useSession()
  const [all, setAll] = useState(false)
  const { prepared } = props.decision
  const [first, ...rest] = [...prepared].sort(
    (a, b) => Number(b.forPerson === me.id) - Number(a.forPerson === me.id)
  )
  if (first === undefined) return null
  return (
    <>
      {(all ? [first, ...rest] : [first]).map((one) => (
        <Prepared key={one.id} {...props} prepared={one} />
      ))}
      {all || rest.length === 0 ? null : (
        <button
          type="button"
          className={css.others}
          data-more-prepared={rest.length}
          onClick={() => setAll(true)}
        >
          {`Show ${rest.length} more from agents`}
        </button>
      )}
    </>
  )
}

const partOf = (view: InstanceView, key: string): PartLike =>
  view.tracker
    .find((step) => step.key === view.status.currentStep)
    ?.parts?.find((part) => part.key === key) ?? { key }

function Prepared(props: Shared & { readonly prepared: PreparedDecision }): ReactNode {
  const { prepared, view, decision, labelOf } = props
  const { agent, because, outdated } = prepared
  const { me } = useSession()
  const { nameOf } = usePeople()
  const phone = usePhone()
  const used = decision.used === prepared.id
  // On a phone the card took the room of the request that it is about, so the words and the reasons fold.
  const [open, setOpen] = useState(!phone)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const mine = prepared.forPerson === me.id
  const outcome = outcomeName(view, prepared.outcome)
  const fields = new Map(view.fields.map((field) => [field.key, field] as const))
  const answers = Object.entries(prepared.values ?? {})
  const changed = (prepared.changedFields ?? []).map(labelOf)
  const head = (
    <p className={css.head}>
      <Icon icon={AgentIcon} size="sm" color="secondary" />
      <span>
        <strong>{`Prepared by ${agent.name}`}</strong>
        {`, for ${mine ? 'you' : nameOf(prepared.forPerson, view.names)}`}
        {prepared.standsFor === undefined
          ? null
          : `, in the place of ${nameOf(prepared.standsFor, view.names)}`}
        {prepared.part === undefined ? null : ` (${partName(partOf(view, prepared.part))})`}
      </span>
      <span className={css.when}>
        <When at={prepared.at} />
      </span>
    </p>
  )
  if (used) {
    return (
      <section className={css.prepared} data-prepared={prepared.id} data-used="">
        {head}
        <p className={css.quiet} role="status">
          {`Its words are filled in below. Check them, then choose ${outcome} or another outcome.`}
        </p>
      </section>
    )
  }
  return (
    <section
      className={css.prepared}
      aria-label={`Prepared by ${agent.name}`}
      data-prepared={prepared.id}
      data-outdated={outdated ? '' : undefined}
      data-folded={open ? undefined : ''}
    >
      {head}
      {outdated ? (
        <p className={css.outdated} data-prepared-outdated="">
          {`Out of date: ${changed.length === 0 ? 'an answer' : list(changed)} changed since.`}
        </p>
      ) : null}
      <p className={css.proposes}>
        {'Proposes '}
        <strong data-prepared-outcome={prepared.outcome}>{outcome}</strong>
        {prepared.comment === undefined ? '' : open ? ', with the comment:' : ', with a comment'}
      </p>
      {prepared.comment === undefined || !open ? null : (
        <blockquote className={css.words}>{prepared.comment}</blockquote>
      )}
      {open ? (
        <>
          {answers.length === 0 ? null : (
            <dl className={css.values}>
              {answers.map(([key, value]) => {
                const field = fields.get(key)
                return (
                  <div key={key}>
                    <dt>{labelOf(key)}</dt>
                    <dd>
                      {answerWords(
                        value as JsonValue,
                        field?.control as Control | undefined,
                        field?.currency
                      )}
                    </dd>
                  </div>
                )
              })}
            </dl>
          )}
          <ul className={css.because} aria-label="What it rests on">
            {because.map(({ field, text }) =>
              field === undefined ? (
                <li key={text}>{text}</li>
              ) : (
                <li key={field}>
                  <button type="button" onClick={() => props.onShow(field)} data-because={field}>
                    {labelOf(field)}
                  </button>
                </li>
              )
            )}
          </ul>
        </>
      ) : null}
      {problem === undefined ? null : (
        <p className={css.outdated} role="alert">
          {problem.message}
        </p>
      )}
      <div className={css.acts}>
        {phone ? (
          <Button
            label={open ? 'Hide' : 'Show'}
            size="sm"
            variant="ghost"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          />
        ) : null}
        {mine ? (
          <>
            {open ? (
              <Button
                label="Set aside"
                size="sm"
                variant="ghost"
                isDisabled={props.acting}
                data-set-aside=""
                onClick={() => void decision.setAside(prepared.id).then(setProblem)}
              />
            ) : null}
            <Button
              label={outdated ? 'Use anyway' : 'Use this'}
              size="sm"
              isDisabled={props.acting}
              data-use-prepared=""
              onClick={() => decision.use(prepared)}
            />
          </>
        ) : null}
      </div>
    </section>
  )
}
