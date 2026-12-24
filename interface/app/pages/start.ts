// Issue #181, #187, #262, #290, S06, S07, FM-1, FM-7, ID-3, RT-3, RT-4, RT-5,
// DX-1, ADR 0014: the start form of a published flow. The first change starts
// a private draft, each later change is one draft edit, and the device keeps
// every edit sealed until the server acknowledged it (I15).

import { type Operation, readFlow, readInstance } from '../../client/client.js'
import { buildForm, clearErrors } from '../controls.js'
import { formModel, type JsonValue, stepKeys, withOptions } from '../form.js'
import { type RouteStep, routeOf } from '../format.js'
import { routeStrip } from '../parts.js'
import { navigate } from '../router.js'
import { readTitles } from '../rows.js'
import { instanceHref, type PageContext, slugOf } from '../shell.js'
import { localFirst } from '../sync.js'
import { button, h } from '../ui.js'

const INSTANCE_STARTED = 'instance.started@1'
const DRAFT_EDITED = 'draft.edited@1'

/** The submit names the step it goes to, unless a condition may skip that step. */
export function submitLabel(route: readonly RouteStep[], current = 0): string {
  const next = route[current + 1]
  if (next === undefined) return 'Finish'
  return next.conditional ? 'Send' : `Send to ${next.name}`
}

export async function render(ctx: PageContext): Promise<void> {
  const { host, actor, clock, ids, sync } = ctx
  const { store } = sync
  const slug = slugOf(ctx.url)
  const [flow, titles, names, people] = await Promise.all([
    readFlow(slug),
    ctx.session === undefined ? undefined : readTitles(),
    ctx.names(),
    ctx.people(),
  ])
  if (ctx.signal.aborted) return
  ctx.watch({ flow: slug })
  const title = titles?.get(slug)?.title ?? flow.slug
  ctx.title(title)
  const route = routeOf(flow.definition, names)
  const stepKey = stepKeys(flow.definition)[0]
  if (stepKey === undefined) throw new Error('the flow has no step to show')
  // What the connector reads answered fills the option lists and the defaults (FM-6).
  const reads = (flow.form ?? {}) as { options?: unknown; defaults?: Record<string, JsonValue> }
  const model = formModel(flow.definition, stepKey, reads.defaults)
  const view = buildForm(withOptions(model, reads.options), () => true, people)
  const status = h('p', { class: 'status', role: 'status' })

  // A refresh shows the device's copy at once (RT-4): the store remembers
  // which draft this flow holds. A draft that already went out is over, so the
  // page starts a new one.
  const remembered = store === undefined ? undefined : await store.draftOf(slug)
  let held = remembered === undefined ? undefined : await store?.readDraft(remembered)
  if (remembered !== undefined && held?.state === 'synced') {
    const sent = await readInstance(remembered, actor)
      .then((instance) => instance.status.state !== 'draft')
      .catch(() => false)
    if (sent) {
      await store?.forgetDraft(remembered)
      held = undefined
    }
  }
  const instanceId = remembered !== undefined && held !== undefined ? remembered : ctx.instanceIds()
  const draft = { started: held !== undefined, version: held?.version ?? 0 }
  if (held !== undefined) {
    view.set(held.values)
    view.mark(undefined, held.state)
    status.textContent = held.state === 'saved' ? 'Saved on this device' : 'Synced'
    status.dataset.calm = ''
  }
  const href = instanceHref(ctx.url, slug, instanceId)
  const local = localFirst({
    sync,
    view,
    status,
    slug,
    instanceId,
    draft,
    actor,
    clock,
    ids,
    submitted: () => {
      void store?.forgetDraft(instanceId)
      if (!ctx.signal.aborted) navigate(href)
    },
  })
  const save = async (): Promise<void> => {
    clearErrors(view.form)
    const values = view.read()
    await store?.saveDraft(instanceId, values, 'saved', draft.version)
    await store?.rememberDraft(slug, instanceId)
    const operation: Operation = {
      id: ids(),
      type: draft.started ? DRAFT_EDITED : INSTANCE_STARTED,
      at: clock(),
      actor,
      payload: draft.started ? { instanceId, values } : { flow: slug, instanceId, values },
    }
    draft.started = true
    await local.post(operation)
    if (status.textContent !== 'Synced') return
    // The start minted the instance; the person follows the link to the draft
    // (S06, DX-1).
    if (view.form.querySelector('.instance-link') !== null) return
    view.form.appendChild(
      h('p', { class: 'instance-link' }, 'Draft kept. ', h('a', { href }, 'Open its page'))
    )
  }
  view.form.append(
    h(
      'div',
      { class: 'action-bar' },
      status,
      h(
        'div',
        { class: 'bar-buttons' },
        button({
          label: submitLabel(route),
          kind: 'primary',
          icon: 'send',
          dataset: { submit: '' },
          onClick: () => local.submit(),
        }),
        button({ label: 'Save', dataset: { start: '' }, onClick: () => void save() })
      )
    )
  )
  host.append(
    h('h1', null, title),
    // Anonymous access is an explicit setting of the flow, and the form says
    // so where the person fills it in, not only in the builder (ID-3).
    ...(flow.definition.anonymous === true
      ? [
          h(
            'p',
            { class: 'warning', dataset: { anonymous: '' } },
            'Anonymous access: this flow can be started without signing in, and a submission made that way names no person.'
          ),
        ]
      : []),
    h(
      'details',
      { class: 'outline', open: globalThis.matchMedia?.('(min-width: 900px)').matches ?? true },
      h('summary', null, `Goes through ${route.length} ${route.length === 1 ? 'step' : 'steps'}`),
      routeStrip(route, true)
    ),
    view.form.querySelector('.required') === null
      ? ''
      : h('p', { class: 'small muted' }, 'A star marks what needs an answer.'),
    view.form
  )
  if (store !== undefined && (await store.pending()).length > 0) void sync.flush()
}
