// ID-5, I8, ADR 0012: what a route module needs of the server to know who asks.
// `server/http.ts` makes one and gives it to each module that mounts routes.

import type { Context } from 'hono'
import type { Pool } from 'pg'
import type { Grant } from '../engine/authorize.js'
import type { FlowDefinition } from '../engine/definition.js'
import type { ProjectedInstance } from '../engine/instances.js'
import type { Log } from '../engine/operation.js'
import type { TargetResolver } from '../engine/routing.js'
import type { BoardReader } from './board.js'
import type { Config } from './config.js'
import type { Principal } from './db.js'

/** One request that signed in: who asks, and whether it may change something. */
export type Caller = { readonly principal: Principal }

export type Door = {
  readonly config: Config
  readonly pool: Pool
  /**
   * The caller, or the answer to one who may not go on: 401 without a session
   * and, for a change, 403 without the CSRF token (ADR 0012).
   */
  readonly enter: (
    c: Context,
    use?: 'read' | 'change'
  ) => Promise<{ readonly caller: Caller } | { readonly refusal: Response }>
  /** Whether grants let their holder read a flow (I8). */
  readonly mayReadFlow: (grants: readonly Grant[], slug: string) => boolean
  /** Tell the open pages of one person, and nobody else, to read their notifications again. */
  readonly tell: (
    person: string,
    change: { readonly seq: number; readonly eventType: string }
  ) => void
  /**
   * Decide and append one intent on the path of `POST /api/v1/operations`, for a
   * caller who came in through `enter`. An intent `before` it on the same
   * request lands with it, or neither does (I2).
   */
  readonly apply: (
    c: Context,
    principal: Principal,
    intent: Record<string, unknown>,
    before?: Record<string, unknown>
  ) => Promise<Response>
  /** A CSV file that is sent while it is read. */
  readonly csv: (c: Context, name: string, lines: AsyncIterable<string>) => Response
  /** Who the targets of an instance are now, so that a read authorizes with the live groups and teams (AS-4). */
  readonly resolver: (
    log: Log,
    definition: FlowDefinition,
    instance: ProjectedInstance
  ) => Promise<TargetResolver>
  /** Who reads the list of requests, with the time and the directory for a name that the cache lacks. */
  readonly reader: (principal: Principal) => BoardReader
  /** The JSON object of a body, or undefined. */
  readonly body: (c: Context) => Promise<Record<string, unknown> | undefined>
}
