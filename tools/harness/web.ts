import { createServer } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import type { State } from '../../engine/apply.js'
import { type BoardInstance, boardRow } from '../../engine/board.js'
import { decides, visibleComments } from '../../engine/comments.js'
import { publishedByHash } from '../../engine/flow.js'
import { instanceOf } from '../../engine/instances.js'
import { requestNumbers } from '../../engine/request.js'
import { mayRead } from '../../engine/status.js'
import { DEFAULT_UNDO_HOURS } from '../../engine/undo.js'
import { mountInterface } from '../../server/static.js'
import {
  directoryOf,
  grantsApplying,
  groupsOf,
  type Managers,
  type Membership,
} from './directory.js'
import type { Api, ApiOptions } from './server.js'

// ADR 0025, I6, I12: what the present interface needs in front of the harness
// server. That interface reads a session and never takes a principal from its
// address, so here a cookie names the principal and this module answers the
// session. Its files are those of the build, with the headers of the release
// server, so a golden path also proves that the page works under its policy.
// The reads that a request page makes beside the instance read come from the
// same log through the engine; nothing here decides anything.

/** The cookie that names the principal of a harness page. */
export const ACTOR_COOKIE = 'coforms_harness_actor'

const HOUR_MS = 3_600_000

export type WebOptions = Pick<ApiOptions, 'grants' | 'bootstrap' | 'resolve'> & {
  readonly membership?: Membership
  readonly managers?: Managers
}

/** A person of a scenario by a name that a page can show: `user:lee` is "Lee". */
export const nameOf = (id: string): string => {
  const word = id.slice(id.indexOf(':') + 1).replaceAll(/[-_]/g, ' ')
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** Serve the built interface and its session in front of a harness API. */
export async function startWeb(
  api: Api,
  options: WebOptions
): Promise<{ readonly origin: string; readonly stop: () => Promise<void> }> {
  const app = new Hono()
  const behind = `http://127.0.0.1:${api.port()}`
  const actorOf = (c: Context): string => getCookie(c, ACTOR_COOKIE) ?? ''
  const grantsOf = (state: State, actor: string) =>
    options.grants ?? grantsApplying(state.log, actor, options.bootstrap, options.membership)

  /** One request that the actor may read, with what the engine's reads take. */
  const opened = (id: string, actor: string) => {
    const state = api.state()
    const instance = instanceOf(state.log, id)
    const published =
      instance === undefined ? undefined : publishedByHash(state.log, instance.definitionVersion)
    if (instance === undefined || published === undefined) return undefined
    const context = {
      flow: published.slug,
      definition: published.definition,
      log: state.log,
      grants: grantsOf(state, actor),
    }
    return mayRead(actor, instance, context) ? { instance, published, context } : undefined
  }
  const numberOf = (id: string): string => requestNumbers(api.state().log).get(id) ?? id
  const people = (): Readonly<Record<string, string>> =>
    Object.fromEntries(
      [
        ...api.state().log.flatMap((event) => (event.actor === undefined ? [] : [event.actor])),
        ...Object.keys(options.membership ?? {}),
      ].map((id) => [id, nameOf(id)])
    )

  app.use('/api/v1/*', async (c, next) =>
    actorOf(c) === '' ? c.json({ error: 'no session' }, 401) : next()
  )
  app.get('/api/v1/session', (c) => {
    const id = actorOf(c)
    return c.json({
      principal: { id, displayName: nameOf(id), groups: groupsOf(options.membership, id) },
      grants: grantsOf(api.state(), id),
      expiresAt: Number.MAX_SAFE_INTEGER,
      csrfToken: 'harness',
    })
  })
  // The page asks for the row of one request by its id; the harness keeps no list.
  app.get('/api/v1/instances', (c) => {
    const actor = actorOf(c)
    const found = opened(c.req.query('q') ?? '', actor)
    const rows = found === undefined ? [] : [rowOf(found, api.state(), options)]
    return c.json({
      counts: NO_COUNTS,
      items: rows,
      total: rows.length,
      seq: api.state().log.length,
    })
  })
  app.get('/api/v1/instances/:id/comments', (c) => {
    const actor = actorOf(c)
    const found = opened(c.req.param('id'), actor)
    if (found === undefined) return c.json({ error: 'not readable' }, 403)
    return c.json({
      comments: visibleComments(actor, found.instance, found.context),
      names: people(),
      starter: found.instance.starter,
      restrict: decides(actor, found.instance, found.context),
      unseen: 0,
    })
  })
  app.put('/api/v1/instances/:id/comments/seen', (c) => c.json({ seq: 0 }))
  for (const nothing of ['instances/:id/mail', 'instances/:id/readers', 'inbox', 'views']) {
    app.get(`/api/v1/${nothing}`, (c) => c.json([]))
  }
  app.get('/api/v1/notifications', (c) => c.json({ items: [], unread: 0 }))
  app.get('/api/v1/instances/:id', async (c) => {
    const id = c.req.param('id')
    const answer = await fetch(
      `${behind}/api/v1/instances/${encodeURIComponent(id)}?actor=${encodeURIComponent(actorOf(c))}`
    )
    if (!answer.ok) return c.body(await answer.text(), answer.status as 403)
    const view = (await answer.json()) as { readonly closedAt?: number }
    const { published } = opened(id, actorOf(c)) ?? {}
    const hours = published?.definition.undoHours ?? DEFAULT_UNDO_HOURS
    return c.json({
      ...view,
      number: numberOf(id),
      subject: published?.slug ?? id,
      names: people(),
      ...(view.closedAt === undefined ? {} : { undoUntil: view.closedAt + hours * HOUR_MS }),
    })
  })
  // Everything else of the API is the harness server's, asked as the actor.
  app.all('/api/v1/*', async (c) => {
    const url = new URL(c.req.url)
    url.searchParams.set('actor', actorOf(c))
    const body = c.req.method === 'GET' ? {} : { body: await c.req.text() }
    const answer = await fetch(
      `${behind}${url.pathname}${c.req.method === 'GET' ? url.search : ''}`,
      {
        method: c.req.method,
        headers: { 'content-type': 'application/json' },
        ...body,
      }
    )
    return c.body(await answer.text(), answer.status as 200, {
      'content-type': answer.headers.get('content-type') ?? 'application/json',
    })
  })
  mountInterface(app)

  const server = createServer(getRequestListener(app.fetch))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections()
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  }
}

const NO_COUNTS = {
  all: 0,
  waiting: 0,
  unclaimed: 0,
  overdue: 0,
  unroutable: 0,
  done: 0,
  rejected: 0,
  withdrawn: 0,
  cancelled: 0,
  draft: 0,
}

/** The row of the list for one request, as the release server answers it. */
function rowOf(
  found: {
    readonly instance: NonNullable<ReturnType<typeof instanceOf>>
    readonly published: NonNullable<ReturnType<typeof publishedByHash>>
  },
  state: State,
  options: WebOptions
) {
  const { instance, published } = found
  const own = state.log.filter((event) => event.payload.instanceId === instance.instanceId)
  const resolve =
    options.resolve ??
    directoryOf(
      state.log,
      options.membership,
      options.managers
    )(instance.starter, instance.values ?? {})
  const { flow, definitionVersion, starter, holder, assignees, ...rest } = boardRow(
    {
      ...instance,
      number: requestNumbers(state.log).get(instance.instanceId),
      submittedAt: own.find((event) => event.type === 'instance.submitted@1')?.at,
      updatedAt: own.at(-1)?.at,
    } as BoardInstance,
    { definition: published.definition, log: own, now: own.at(-1)?.at ?? 0, resolve }
  )
  const person = (id: string) => ({ id, displayName: nameOf(id) })
  return {
    ...rest,
    subject: flow,
    flowSlug: flow,
    version: published.version,
    starter: person(starter ?? ''),
    ...(holder === undefined ? {} : { holder: person(holder) }),
    assignees: assignees.map(person),
    assigneeCount: assignees.length,
  }
}
