// Issue #290, FM-3, FM-4, AS-2, AS-7, AC-4, S09, S11: the open sheet. The
// answers so far, the fields of this step, and the decision in a bar that
// stays in reach on a phone. A person who may act decides at once: the page
// posts the claim (AS-2) and then the decision.

import type { InstanceView, Operation } from '../../client/client.js'
import { answers, buildForm, clearErrors, type FormView } from '../controls.js'
import { formModel, type JsonValue } from '../form.js'
import { groupOf, humanize, outcomeLabel } from '../format.js'
import { submitLabel } from '../pages/start.js'
import type { Row } from '../rows.js'
import type { PageContext } from '../shell.js'
import { localFirst } from '../sync.js'
import { button, type Child, h } from '../ui.js'
import { sendBackDialog, takeover } from './actions.js'
import { currentOf, type Desk, type Facts, type Fail, type Intent } from './desk.js'
import { needsComment, takesComment } from './outcomes.js'
import { reboundOf } from './rebound.js'

const DRAFT_EDITED = 'draft.edited@1'
const STEP_CLAIMED = 'step.claimed@1'
const STEP_DECIDED = 'step.decided@1'
const STEP_COMPLETED = 'step.completed@1'

export function task(desk: Desk, facts: Facts): HTMLElement {
  const { view, names, people, row } = facts
  const { ctx } = desk
  const stepKey = view.status.currentStep ?? ''
  // The read serves JSON values (FM-7). The generated type widens them to
  // unknown, so the form narrows them at this seam and checks nothing.
  const values = view.values as Readonly<Record<string, JsonValue>>
  const model = formModel(undefined, stepKey, values, view)
  const status = h('p', { class: 'status', role: 'status' })
  if (view.status.state === 'draft') {
    const form = buildForm(model, (entry) => entry.editable, people)
    draftActions(desk, facts, form, status)
    return form.form
  }
  const known = model.fields.filter((entry) => !entry.editable)
  const mine = view.status.holder === ctx.actor
  const free = view.status.holder === undefined && groupOf(currentOf(view)) === undefined
  const named = row?.assignees?.some((person) => person.id === ctx.actor) === true
  // The list names the reader as one who may act, so the page needs no claim first.
  const direct = free && named && view.allowedOutcomes.length > 0
  const decides = view.canDecide || mine || direct
  const form = buildForm(
    { ...model, fields: decides ? model.fields.filter((entry) => entry.editable) : [] },
    () => true,
    people
  )
  if (known.length > 0) form.form.prepend(answers(known, names, ctx.now()))
  const fail: Fail = (error) => form.refuse(status, error)

  const carried = desk.carried()
  const comment = h('textarea', {
    name: 'decision-comment',
    rows: 1,
    placeholder: 'Comment (optional)',
    aria: { label: 'Comment (optional)' },
    value: carried?.comment ?? '',
    dataset: view.canDecide ? { decisionComment: '' } : { outcomeComment: '' },
  })
  if (carried !== undefined) {
    form.set(carried.values)
    if (carried.refusal !== undefined) fail(carried.refusal)
  }
  let touched = carried !== undefined
  // A signature is no edit, and it moves to the next paint with the answers (FM-8).
  const answered = (): Record<string, JsonValue> => ({ ...form.read(), ...form.marks() })
  form.form.addEventListener('input', () => {
    touched = true
  })
  let refused: unknown = carried?.refusal
  desk.work = () =>
    touched || refused !== undefined || Object.keys(form.marks()).length > 0
      ? { step: stepKey, values: answered(), comment: comment.value, refusal: refused }
      : undefined

  // The claim of a direct decision stands even when the decision is refused
  // (FM-4), so a second try does not claim again.
  let version = view.version
  let claimed = mine
  const decide = (outcome: string): void => {
    const words = comment.value.trim()
    if (words === '' && needsComment(view, outcome)) {
      status.textContent = `Say why: ${humanize(outcome).toLowerCase()} needs a comment.`
      comment.setAttribute('aria-invalid', 'true')
      comment.placeholder = 'Say why'
      comment.focus()
      return
    }
    const said = words === '' ? {} : { comment: words }
    const intents: Intent[] = []
    if (view.canDecide) {
      intents.push({ type: STEP_DECIDED, payload: { version, outcome, ...said } })
    } else {
      if (!claimed) {
        intents.push({ type: STEP_CLAIMED, payload: { expectedVersion: version } })
      }
      intents.push({
        type: STEP_COMPLETED,
        payload: {
          version: claimed ? version : version + 1,
          outcome,
          values: answered(),
          ...said,
        },
      })
    }
    void desk.act({
      intents,
      onward: true,
      said: (after) => movedOn(facts, after, outcome),
      fail: (error) => {
        refused = error
        if (!claimed && !view.canDecide) {
          claimed = true
          version += 1
        }
        fail(error)
      },
    })
  }

  const bar: Child[] = []
  if (decides) {
    // A step takes a send back from its holder (WF-3), beside any outcome it
    // names; a reader who may claim becomes the holder first.
    const back = (mine || direct) && view.previousSteps.length > 0
    for (const outcome of view.allowedOutcomes.filter((entry) => entry !== 'send_back')) {
      bar.push(outcomeButton(outcome, () => decide(outcome)))
    }
    if (back) {
      bar.push(
        button({
          label: 'Send back',
          dataset: {
            open: 'send-back',
            outcome: view.allowedOutcomes.includes('send_back') ? 'send_back' : undefined,
          },
          onClick: () => sendBackDialog(desk, facts, claimed ? version : undefined),
        })
      )
    }
  }
  const claim =
    free && mayClaim(ctx, row)
      ? button({
          label: 'Claim',
          kind: direct ? 'quiet' : 'primary',
          dataset: { claim: '' },
          onClick: () => {
            void desk.act({
              intents: [{ type: STEP_CLAIMED, payload: { expectedVersion: view.version } }],
              said: () => 'Claimed',
              opens: true,
              fail,
            })
          },
        })
      : null
  // A reader who may decide at once needs no claim, but may take the task now
  // and decide later (AS-2).
  if (direct && claim !== null) {
    claim.title = 'Take it now and decide later'
    form.form.prepend(h('div', { class: 'claim-line' }, claim))
  } else if (claim !== null) bar.push(claim)
  // How many outcomes the read offers the holder (AC-4, S11): the scopes
  // decide, so a reviewer with only send back counts none.
  const count = mine
    ? h('span', { hidden: true, dataset: { outcomeCount: '' } }, view.allowedOutcomes.length)
    : null
  form.form.append(
    ...[
      count,
      takeover(desk, view),
      bar.length === 0
        ? status
        : h(
            'div',
            { class: 'action-bar decision-bar', dataset: { decision: '' } },
            status,
            decides && takesComment(view) ? comment : null,
            h('div', { class: 'bar-buttons' }, bar)
          ),
    ].filter((part) => part !== null)
  )
  return form.form
}

/** What the reader reads after a decision: the act, and who has it now. */
function movedOn(facts: Facts, after: InstanceView | undefined, outcome: string): string {
  const { route, view } = facts
  const label = outcomeLabel(outcome)
  const key = after?.status.currentStep
  if (key === undefined || key === view.status.currentStep) return label
  const next = route.find((step) => step.key === key)?.name ?? humanize(key)
  return `${label}. Sent to ${next}`
}

/**
 * Whether to offer the claim (AS-2). Where the list names everyone who may act
 * and the reader is not one of them, the control would only be refused.
 */
function mayClaim(ctx: PageContext, row: Row | undefined): boolean {
  if (row?.assignees === undefined || row.assigneeCount === undefined) return true
  if (row.assigneeCount === 0 || row.assignees.length < row.assigneeCount) return true
  return row.assignees.some((person) => person.id === ctx.actor)
}

function outcomeButton(outcome: string, onClick: () => void): HTMLButtonElement {
  const refuses = outcome === 'reject' || outcome === 'decline' || outcome === 'deny'
  return button({
    label: humanize(outcome),
    kind: refuses ? 'danger' : 'primary',
    dataset: { outcome },
    onClick,
  })
}

/**
 * The draft of the starter (ADR 0014, RT-3, FM-4): every change saves itself,
 * Save posts the values as one edit, and the submit carries the version the
 * page read (I5). The engine validates and routes.
 */
function draftActions(desk: Desk, facts: Facts, form: FormView, status: HTMLElement): void {
  const { ctx, id, slug } = desk
  const { view, route } = facts
  const { store } = ctx.sync
  const draft = { started: true, version: view.version }
  const local = localFirst({
    sync: ctx.sync,
    view: form,
    status,
    slug,
    instanceId: id,
    draft,
    actor: ctx.actor,
    clock: ctx.clock,
    ids: ctx.ids,
    submitted: () => {
      void store?.forgetDraft(id)
      void desk.render('Sent')
    },
  })
  // The device's unacknowledged edits win over the server's copy (RT-4, I15):
  // they are queued and will reach it.
  void store?.readDraft(id).then((held) => {
    if (held === undefined || held.state !== 'saved') return
    form.set(held.values)
    form.mark(undefined, 'saved')
    status.textContent = 'Saved on this device'
    status.dataset.calm = ''
    draft.version = Math.max(draft.version, held.version)
    void ctx.sync.flush()
  })
  const save = async (): Promise<void> => {
    clearErrors(form.form)
    const values = form.read()
    await store?.saveDraft(id, values, 'saved', draft.version)
    const operation: Operation = {
      id: ctx.ids(),
      type: DRAFT_EDITED,
      at: ctx.clock(),
      actor: ctx.actor,
      payload: { instanceId: id, values },
    }
    await local.post(operation)
  }
  form.form.append(
    h(
      'div',
      { class: 'action-bar' },
      status,
      h(
        'div',
        { class: 'bar-buttons' },
        button({
          label: route.length === 0 ? 'Send' : submitLabel(route),
          kind: 'primary',
          icon: 'send',
          dataset: { submit: '' },
          onClick: () => local.submit(),
        }),
        button({ label: 'Save', dataset: { saveDraft: '' }, onClick: () => void save() })
      )
    )
  )
  const rebound = reboundOf(view.rebound)
  for (const key of rebound?.newRequired ?? []) {
    const row = form.row(key)
    if (row !== undefined) row.dataset.newRequired = 'true'
  }
  for (const misfit of rebound?.misfits ?? []) {
    const row = form.row(misfit.key)
    if (row !== undefined) row.dataset.misfit = 'true'
  }
}
