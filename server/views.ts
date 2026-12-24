// VT-12, I8, I14, ADR 0028: the saved views of the request list, over HTTP. The
// engine decides who sees and who changes one (engine/views.ts). The server
// checks that the list understands what a view says.

import type { Hono } from 'hono'
import { authorize } from '../engine/authorize.js'
import {
  deleteView,
  type SavedView,
  saveView,
  VIEW_CHANGE_TYPE,
  type ViewChange,
  type ViewDraft,
  type ViewReader,
  viewsOf,
  visibleViews,
} from '../engine/views.js'
import { readBoardQuery, VIEW_FILTERS } from './board.js'
import {
  appendOperation,
  type Principal,
  readDisplayNames,
  readEventsOfTypes,
  readLog,
} from './db.js'
import type { Door } from './door.js'
import { newOperationId } from './ids.js'
import { grantsFor, teamsHeldBy } from './intents.js'

const MAX_NAME = 80
const MAX_COLUMNS = 40
const MAX_WORD = 100

const deps = { clock: () => Date.now(), ids: () => newOperationId() }

export function mountViews(app: Hono, door: Door): void {
  const { pool } = door

  const readerOf = async (principal: Principal): Promise<ViewReader> => {
    const log = await readLog(pool)
    return {
      id: principal.id,
      teams: new Set(teamsHeldBy(log, principal)),
      administers: authorize(grantsFor(log, principal), 'org.grants', 'org'),
    }
  }
  const viewLog = () => readEventsOfTypes(pool, [VIEW_CHANGE_TYPE])
  const shown = async (views: readonly SavedView[], reader: string) => {
    const names = await readDisplayNames(pool, [...new Set(views.map((view) => view.owner))])
    return views.map(({ owner, ...view }) => ({
      ...view,
      owner: { id: owner, displayName: names.get(owner) ?? owner },
      mine: owner === reader,
    }))
  }

  app.get('/api/v1/views', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const reader = await readerOf(principal)
    return c.json(await shown(visibleViews(await viewLog(), reader), principal.id))
  })

  app.post('/api/v1/views', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const draft = readView(await door.body(c))
    if (typeof draft === 'string') return c.json({ error: draft }, 400)
    const id = newOperationId()
    const result = saveView(await viewLog(), id, draft, await readerOf(principal), deps)
    if (!result.accepted) return c.json({ error: result.reason }, result.status)
    return c.json(await answer(id, result, principal.id), 201)
  })

  app.put('/api/v1/views/:id', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const draft = readView(await door.body(c))
    if (typeof draft === 'string') return c.json({ error: draft }, 400)
    const id = c.req.param('id')
    const log = await viewLog()
    if (!viewsOf(log).some((view) => view.id === id)) {
      return c.json({ error: `there is no view ${id}` }, 404)
    }
    const result = saveView(log, id, draft, await readerOf(principal), deps)
    if (!result.accepted) return c.json({ error: result.reason }, result.status)
    return c.json(await answer(id, result, principal.id))
  })

  app.delete('/api/v1/views/:id', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const reader = await readerOf(entered.caller.principal)
    const result = deleteView(await viewLog(), c.req.param('id'), reader, deps)
    if (!result.accepted) return c.json({ error: result.reason }, result.status)
    await appendOperation(pool, result.operation)
    return c.body(null, 204)
  })

  async function answer(id: string, result: ViewChange & { accepted: true }, reader: string) {
    await appendOperation(pool, result.operation)
    const saved = viewsOf(await viewLog()).filter((view) => view.id === id)
    return (await shown(saved, reader))[0]
  }
}

/** Read a view that a client sent, or say why the list would not understand it. */
function readView(body: Record<string, unknown> | undefined): ViewDraft | string {
  const { name, query = {}, columns = [], sort, order, density, team } = body ?? {}
  if (typeof name !== 'string' || name.trim() === '' || name.trim().length > MAX_NAME) {
    return `a view needs a name of 1 to ${MAX_NAME} characters`
  }
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    return 'query is an object with the filters of the list'
  }
  const filters = Object.entries(query)
  for (const [key, value] of filters) {
    if (!VIEW_FILTERS.includes(key)) return `query knows ${VIEW_FILTERS.join(', ')}`
    if (typeof value !== 'string' || value.length > 500) return `${key} is a text`
  }
  if (
    !Array.isArray(columns) ||
    columns.length > MAX_COLUMNS ||
    !columns.every((key) => typeof key === 'string' && key !== '' && key.length <= MAX_WORD)
  ) {
    return `columns is a list of at most ${MAX_COLUMNS} names`
  }
  if (order !== undefined && order !== 'asc' && order !== 'desc') return 'order is asc or desc'
  if (density !== undefined && density !== 'compact' && density !== 'balanced') {
    return 'density is compact or balanced'
  }
  if (sort !== undefined && typeof sort !== 'string') return 'sort is the name of a column'
  if (team !== undefined && (typeof team !== 'string' || team === '')) return 'team is a name'
  const values: Record<string, string | undefined> = { ...query, sort, order }
  const read = readBoardQuery((key) => values[key])
  if ('error' in read) return read.error
  return {
    name: name.trim(),
    query: Object.fromEntries(filters) as Record<string, string>,
    columns: [...new Set(columns as string[])],
    ...(sort === undefined ? {} : { sort }),
    ...(order === undefined ? {} : { order }),
    ...(density === undefined ? {} : { density }),
    ...(team === undefined ? {} : { team }),
  }
}
