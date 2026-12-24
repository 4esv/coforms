// SE-6, SE-7, FM-6, I8, I13, I14, ADR 0023: the systems that CoForms calls,
// for a holder of `org.connectors`: what each one is for, its operations, a
// try of a read, and what became of the last calls. A secret never shows here:
// the page knows its name and whether the server has it.

import {
  appendOperation,
  type Connection,
  type ConnectorChoice,
  listConnectors,
  tryConnector,
} from '../../client/client.js'
import {
  chatOrigin,
  type Definition,
  type HttpDefinition,
  nameFrom,
  outcomeWords,
  PRESETS,
  type Preset,
  presetOf,
  type SqlDefinition,
  secretLines,
} from '../connections.js'
import { humanize, reasonOf } from '../format.js'
import { pageHead, when } from '../parts.js'
import { navigate } from '../router.js'
import type { PageContext } from '../shell.js'
import {
  button,
  chip,
  dialog,
  empty,
  field,
  h,
  linkButton,
  relativeTime,
  serial,
  toast,
} from '../ui.js'

const CONNECTOR_CHANGED = 'config.connector.changed@1'
const HOME = '/?connections=1'

/** A demo calls nobody, so nobody sends a visitor's words anywhere (ID-7). */
const demoNote = (): HTMLElement =>
  h(
    'p',
    { class: 'muted', dataset: { demoNote: '' } },
    'This is a demo: it calls no other system, and its connections stay as they are.'
  )

type HttpOperation = HttpDefinition['operations'][number]

export async function render(ctx: PageContext): Promise<void> {
  ctx.title('Connections')
  const list = await listConnectors()
  const adding = ctx.url.searchParams.get('add')
  const editing = ctx.url.searchParams.get('edit')
  if (adding !== null && adding in PRESETS) {
    ctx.host.append(form(ctx, list, adding as Preset))
    return
  }
  const held = list.find((entry) => entry.name === editing)
  const definition = held?.definition as Definition | undefined
  if (definition?.kind === 'http') {
    ctx.host.append(form(ctx, list, presetOf(definition), held, definition))
    return
  }
  ctx.host.append(
    pageHead('Connections'),
    ...(ctx.session?.demo === true ? [demoNote()] : []),
    list.length === 0
      ? empty({
          title: 'Nothing is connected yet',
          body: 'A connection lets a form take its lists from another system, and tell that system when a step is done.',
          dataset: { connectionsEmpty: '' },
        })
      : h(
          'ul',
          { class: 'connections', dataset: { connections: '' } },
          list.map((entry) => row(ctx, entry))
        ),
    h(
      'section',
      { class: 'connection-add' },
      h('h2', null, 'Add a connection'),
      h(
        'ul',
        { class: 'connection-kinds' },
        Object.entries(PRESETS).map(([key, preset]) =>
          h(
            'li',
            null,
            linkButton({
              label: preset.label,
              icon: key === 'webhook' ? 'send' : key === 'chat' ? 'mail' : 'swap',
              href: `${HOME}&add=${key}`,
              dataset: { connectionAdd: key },
            }),
            h('p', { class: 'small muted' }, preset.says)
          )
        )
      )
    )
  )
}

/** One connection: what it is for, where it goes, what it can do and what it did. */
function row(ctx: PageContext, entry: Connection): HTMLElement {
  const { calls = [] } = entry
  const definition = entry.definition as Definition | undefined
  const address = definition?.kind === 'http' ? definition.url : 'A SQL database'
  const last = calls[0]
  return h(
    'li',
    { dataset: { connection: entry.name } },
    h(
      'div',
      { class: 'connection-head' },
      h('h2', null, humanize(entry.name)),
      entry.secretReady === false
        ? chip('Its secret is not set on the server', 'warn')
        : last === undefined || outcomeWords(last.outcome).tone === 'plain'
          ? null
          : chip(outcomeWords(last.outcome).text, outcomeWords(last.outcome).tone),
      h(
        'span',
        { class: 'connection-tools' },
        definition?.kind === 'http'
          ? linkButton({
              label: 'Edit',
              icon: 'edit',
              kind: 'quiet',
              href: `${HOME}&edit=${encodeURIComponent(entry.name)}`,
              dataset: { connectionEdit: '' },
            })
          : null,
        ctx.session?.demo === true
          ? null
          : button({
              label: 'Remove this connection',
              icon: 'trash',
              iconOnly: true,
              kind: 'quiet',
              dataset: { connectionRemove: '' },
              onClick: () => void remove(ctx, entry.name),
            })
      )
    ),
    entry.purpose === undefined ? null : h('p', null, entry.purpose),
    h('p', { class: 'connection-address' }, h('code', null, address)),
    h(
      'ul',
      { class: 'connection-operations' },
      entry.operations.map((operation) =>
        h(
          'li',
          { dataset: { operation: operation.name } },
          h('span', { class: 'connection-operation' }, humanize(operation.name)),
          h(
            'span',
            { class: 'small muted' },
            [
              operation.access === 'read' ? 'reads' : 'sends',
              ...(operation.parameters.length === 0 ? [] : [operation.parameters.join(', ')]),
            ].join(': ')
          ),
          operation.access === 'read'
            ? button({
                label: 'Try it',
                kind: 'quiet',
                dataset: { connectionTry: operation.name },
                onClick: () => void tryIt(entry.name, operation),
              })
            : null
        )
      )
    ),
    definition?.kind === 'sql' ? queries(definition) : null,
    calls.length === 0
      ? h('p', { class: 'small muted' }, 'It was never called.')
      : h(
          'details',
          { class: 'connection-calls', dataset: { connectionCalls: '' } },
          h(
            'summary',
            null,
            calls.length === 1 ? 'The last call' : `The last ${calls.length} calls`
          ),
          h(
            'ul',
            null,
            calls.map((call) => {
              const words = outcomeWords(call.outcome)
              return h(
                'li',
                { dataset: { call: call.outcome } },
                h('span', null, humanize(call.operation)),
                h('span', { class: `call-${words.tone}` }, words.text),
                call.flow === undefined || call.instanceId === undefined
                  ? null
                  : h(
                      'a',
                      {
                        href: `/?${new URLSearchParams({ flow: call.flow, instance: call.instanceId })}`,
                      },
                      serial(call.instanceId)
                    ),
                when(call.at, relativeTime(call.at, ctx.now()), 'small muted')
              )
            })
          )
        )
  )
}

/** The queries of a SQL connector, to read: an administrator changes them by the CLI or the API. */
function queries(definition: SqlDefinition): HTMLElement {
  return h(
    'details',
    { class: 'connection-calls', dataset: { connectionQueries: '' } },
    h('summary', null, 'The queries'),
    definition.operations.map((operation) =>
      h(
        'figure',
        { class: 'connection-query' },
        h('figcaption', { class: 'small' }, humanize(operation.name)),
        h('pre', null, operation.query)
      )
    )
  )
}

async function remove(ctx: PageContext, name: string): Promise<void> {
  const answer = await dialog({
    title: `Remove ${humanize(name)}?`,
    body: h(
      'p',
      null,
      'Steps that send through it will say that they could not, and lists that come from it keep the options written in the form.'
    ),
    actions: [
      { label: 'Keep it' },
      { label: 'Remove', value: 'remove', kind: 'danger', dataset: { confirmRemove: '' } },
    ],
  })
  if (answer !== 'remove') return
  try {
    await change(ctx, { connector: name, change: 'removed' })
    toast(`${humanize(name)} is removed.`)
    navigate(HOME)
  } catch (error: unknown) {
    toast(reasonOf(error))
  }
}

function change(ctx: PageContext, payload: Record<string, unknown>): Promise<unknown> {
  return appendOperation({
    id: ctx.ids(),
    type: CONNECTOR_CHANGED,
    at: ctx.clock(),
    actor: ctx.actor,
    payload,
  } as Parameters<typeof appendOperation>[0])
}

/** Run a read now and show what it answered. Nothing is stored but the outcome. */
async function tryIt(connector: string, operation: ConnectorChoice): Promise<void> {
  const inputs = new Map(
    operation.parameters
      .filter((name) => name !== 'user')
      .map((name) => [name, h('input', { type: 'text', name, dataset: { tryParam: name } })])
  )
  const result = h('div', {
    class: 'connection-answer',
    role: 'status',
    dataset: { tryAnswer: '' },
  })
  const run = async (): Promise<boolean> => {
    result.replaceChildren(h('p', { class: 'muted' }, 'Asking…'))
    try {
      const params = Object.fromEntries(
        [...inputs]
          .filter(([, input]) => input.value !== '')
          .map(([name, input]) => [name, input.value])
      )
      const { outcome, answer } = await tryConnector({ params }, connector, operation.name)
      const words = outcomeWords(outcome)
      result.replaceChildren(
        h(
          'p',
          { class: `call-${words.tone}` },
          outcome === 'sent'
            ? 'It answered:'
            : words.tone === 'plain'
              ? 'Not asked, this is a demo'
              : words.text
        ),
        ...(answer === undefined ? [] : [h('pre', null, JSON.stringify(answer, null, 2))])
      )
    } catch (error: unknown) {
      result.replaceChildren(h('p', { class: 'error' }, reasonOf(error)))
    }
    return false
  }
  const shown = dialog({
    title: `Try ${humanize(operation.name)}`,
    body: [
      ...[...inputs].map(([name, control]) => field({ label: humanize(name), control })),
      result,
    ],
    actions: [
      { label: 'Close' },
      { label: 'Ask now', value: 'run', kind: 'primary', check: run, dataset: { tryRun: '' } },
    ],
  })
  if (inputs.size === 0) void run()
  await shown
}

// ---- The form ---------------------------------------------------------------

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

function form(
  ctx: PageContext,
  list: readonly Connection[],
  kind: Preset,
  held?: Connection,
  definition: HttpDefinition = PRESETS[kind].definition
): HTMLElement {
  const preset = PRESETS[kind]
  const text = (value: string, props: Record<string, unknown> = {}): HTMLInputElement =>
    h('input', { type: 'text', value, autocomplete: 'off', ...props })
  const name = text(held?.name ?? preset.name, {
    required: true,
    disabled: held !== undefined,
    dataset: { connectionName: '' },
  })
  const purpose = text(held?.purpose ?? '', {
    maxLength: 200,
    placeholder:
      kind === 'chat'
        ? 'Tells the finance channel what was decided'
        : 'Majors and advisors, from the registrar',
    dataset: { connectionPurpose: '' },
  })
  const url = text(definition.url, {
    type: 'url',
    required: true,
    placeholder: preset.address,
    dataset: { connectionUrl: '' },
  })
  const secret = text(definition.secret ?? '', {
    dataset: { connectionSecret: '' },
    placeholder: 'none',
  })
  const lines = h('pre', { dataset: { secretLines: '' } })
  const help = h(
    'details',
    { class: 'connection-secret', open: held === undefined && kind !== 'api' },
    h('summary', null, 'What the server needs'),
    h(
      'p',
      { class: 'small' },
      'The value stays in the configuration of the server, which sends it to this address and nowhere else. Whoever runs the server adds these lines and restarts it.'
    ),
    lines
  )
  const showLines = (): void => {
    help.hidden = secret.value.trim() === ''
    lines.textContent = secretLines(kind, nameFrom(secret.value), url.value || preset.address)
  }
  for (const control of [secret, url]) control.addEventListener('input', showLines)
  showLines()
  const status = h('p', { class: 'status', role: 'status', dataset: { connectionStatus: '' } })
  // The address of a chat webhook is a password: only its host leaves the page.
  if (kind === 'chat') {
    url.addEventListener('change', () => {
      const origin = chatOrigin(url.value.trim())
      if (origin === url.value.trim()) return
      url.value = origin
      status.textContent =
        'The rest of that address is the secret part, so it was not kept here. It goes into the configuration of the server.'
      showLines()
    })
  }

  const operations = h('div', { class: 'connection-forms' })
  const readers: (() => HttpOperation | undefined)[] = []
  const addOperation = (operation: HttpOperation): void => {
    const called = text(operation.name, { required: true, dataset: { operationName: '' } })
    const access = h(
      'select',
      { dataset: { operationAccess: '' } },
      h('option', { value: 'read' }, 'Reads'),
      h('option', { value: 'write' }, 'Sends')
    )
    access.value = operation.access ?? 'write'
    const method = h(
      'select',
      { dataset: { operationMethod: '' } },
      METHODS.map((entry) => h('option', { value: entry }, entry))
    )
    method.value = operation.method
    access.addEventListener('change', () => {
      if (access.value === 'write' && method.value === 'GET') method.value = 'POST'
      if (access.value === 'read' && method.value === 'POST') method.value = 'GET'
    })
    const path = text(operation.path, { required: true, dataset: { operationPath: '' } })
    const params = text((operation.params ?? []).join(', '), {
      placeholder: 'student, term',
      dataset: { operationParams: '' },
    })
    const read = (): HttpOperation => {
      const names = params.value.split(/[\s,]+/).filter((entry) => entry !== '')
      return {
        name: nameFrom(called.value),
        access: access.value,
        method: method.value,
        path: path.value.trim(),
        ...(names.length === 0 ? {} : { params: names }),
        ...(operation.timeoutMs === undefined ? {} : { timeoutMs: operation.timeoutMs }),
      } as HttpOperation
    }
    readers.push(read)
    const box = h(
      'fieldset',
      { class: 'connection-form', dataset: { operationForm: '' } },
      h('legend', { class: 'sr-only' }, 'Operation'),
      field({ label: 'Name', control: called }),
      field({ label: 'What it does', control: access }),
      field({ label: 'Method', control: method }),
      field({ label: 'Path', control: path }),
      field({ label: 'Values it takes', control: params, hint: 'Their names, with commas' }),
      button({
        label: 'Remove this operation',
        icon: 'trash',
        iconOnly: true,
        kind: 'quiet',
        onClick: () => {
          if (readers.length === 1) return
          readers.splice(readers.indexOf(read), 1)
          box.remove()
        },
      })
    )
    operations.append(box)
  }
  for (const operation of definition.operations) addOperation(operation)

  const save = button({
    label: held === undefined ? 'Add the connection' : 'Save',
    kind: 'primary',
    type: 'submit',
    disabled: ctx.session?.demo === true,
    dataset: { connectionSave: '' },
  })
  const submit = async (): Promise<void> => {
    const key = held?.name ?? nameFrom(name.value)
    if (held === undefined && list.some((entry) => entry.name === key)) {
      status.textContent = `There is already a connection called ${key}.`
      return
    }
    const secretName = nameFrom(secret.value)
    save.disabled = true
    try {
      await change(ctx, {
        connector: key,
        change: 'configured',
        definition: {
          kind: 'http',
          ...(purpose.value.trim() === '' ? {} : { purpose: purpose.value.trim() }),
          url: kind === 'chat' ? chatOrigin(url.value.trim()) : url.value.trim(),
          ...(secretName === '' ? {} : { secret: secretName }),
          operations: readers.map((read) => read()),
        },
      })
      toast(held === undefined ? `${humanize(key)} is connected.` : 'Saved.')
      navigate(HOME)
    } catch (error: unknown) {
      save.disabled = false
      status.textContent = reasonOf(error)
    }
  }
  const simple = kind !== 'api'
  const detail = [
    operations,
    button({
      label: 'Add an operation',
      icon: 'plus',
      kind: 'quiet',
      dataset: { operationAdd: '' },
      onClick: () => addOperation({ name: '', access: 'read', method: 'GET', path: '/' }),
    }),
  ]
  return h(
    'form',
    {
      class: 'connection-edit',
      dataset: { connectionForm: kind },
      onSubmit: (event) => {
        event.preventDefault()
        void submit()
      },
    },
    h('a', { class: 'small', href: HOME }, 'Connections'),
    h('h1', null, held === undefined ? preset.label : humanize(held.name)),
    held === undefined ? h('p', { class: 'muted' }, preset.says) : null,
    field({ label: 'Name', control: name, hint: 'What the builder calls it' }),
    field({ label: 'What it is for', control: purpose }),
    field({
      label: kind === 'chat' ? 'Address of the chat service' : 'Address',
      control: url,
      ...(kind === 'chat' ? { hint: 'Only its host is kept here. The rest is a secret.' } : {}),
    }),
    field({
      label: 'Name of its secret',
      control: secret,
      hint: kind === 'webhook' ? 'The key that signs each request' : 'Empty when it needs none',
    }),
    help,
    // A ready-made shape works as it is; its request is there for who wants it.
    simple
      ? h('details', { class: 'connection-calls' }, h('summary', null, 'The request'), detail)
      : h('section', { class: 'connection-request' }, h('h2', null, 'What it can do'), detail),
    status,
    ctx.session?.demo === true ? demoNote() : null,
    h(
      'div',
      { class: 'connection-actions' },
      save,
      linkButton({ label: 'Cancel', kind: 'quiet', href: HOME })
    )
  )
}
