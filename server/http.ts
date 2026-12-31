// Issue #216, DE-1, DE-3, ID-4, ID-5, ID-6, ADR 0011, ADR 0012: the HTTP
// server. It answers the liveness, readiness and version surfaces of DE-3, the
// session and sign-in surfaces of ADR 0012 and the flow surfaces of #220. The
// browser authenticates with the server-side session cookie and the CLI with a
// bearer token; both map to one principal and one session row. A path that
// this slice does not serve answers 404, and the PR says which ones.
//
// Issue #220, DF-1, DF-2, DF-4, DF-5, I4, I5, I8, I14: an administrator
// creates, edits and publishes a flow through the engine. The server resolves
// the request, calls the engine, appends the operation and projects it; the
// engine decides authorization, classification and publication (A9).
//
// Issue #238, S13, WF-4, WF-5, AC-5, I5, I8, I14: a starter withdraws their
// own instance, a principal with `instance.cancel` cancels any instance with a
// reason, and the actor who closed it undoes the close within the flow's undo
// period. The server loads the instance, refuses a stale close view, calls the
// engine and appends the operation the engine decided; the session is the
// actor.

import { createHash } from 'node:crypto'
import type { Server } from 'node:http'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import { deleteCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import {
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client'
import type { Pool } from 'pg'
import { ABSENCE_CHANGE_TYPE, type Absence, awayAt } from '../engine/absence.js'
import { STEP_CLAIMED, STEP_COMPLETED } from '../engine/action.js'
import { activeAgent, coversFlow } from '../engine/agents.js'
import { authorize, type Grant } from '../engine/authorize.js'
import {
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  commentsOf,
  decides,
  isRestricted,
  readableOf,
} from '../engine/comments.js'
import { compileRules } from '../engine/compile.js'
import { STEP_DECIDED } from '../engine/decide.js'
import {
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
  type JsonValue,
  parse,
} from '../engine/definition.js'
import { definitionDiff, type VersionRef } from '../engine/diff.js'
import { dryRun } from '../engine/dryrun.js'
import { classifyChange, type DefinitionChange } from '../engine/edit.js'
import { isOverLimit } from '../engine/fields.js'
import { fileIds } from '../engine/files.js'
import {
  changeTitle,
  createFlow,
  DEFINITION_PUBLISHED,
  type Flow,
  MAX_TITLE,
  mayRename,
  publish,
  publishedByHash,
  publishedFlow,
  publishedVersion,
  push,
  readTitle,
  renameFlow,
  STARTER_DEFINITION,
} from '../engine/flow.js'
import { flowOwner, grantsOf, hasAdministrator } from '../engine/grants.js'
import { contentHash } from '../engine/instance.js'
import {
  type InstanceView,
  instanceOf,
  mayReadStep,
  type ProjectedInstance,
  readInstance,
  readInstanceStep,
  refreshLive,
} from '../engine/instances.js'
import { readableLog } from '../engine/logRead.js'
import { deprovisionedOf } from '../engine/membership.js'
import { definitionByHash, mergeDefinitions } from '../engine/merge.js'
import {
  createOperation,
  type Event,
  eventsOfInstance,
  type Log,
  type Operation,
  type OperationDeps,
} from '../engine/operation.js'
import { partsIn } from '../engine/parts.js'
import { renderInstancePdf } from '../engine/pdf.js'
import { isPreparation, PREPARED_DISMISSED, TASK_PREPARED } from '../engine/prepare.js'
import { readableEvents } from '../engine/readable.js'
import { TASK_REMINDED } from '../engine/remind.js'
import { groupsNamedIn } from '../engine/resolve.js'
import type { TargetResolver } from '../engine/routing.js'
import { loadSandbox } from '../engine/sandbox.js'
import { STEP_SENT_BACK } from '../engine/sendBack.js'
import { formSources, sourcedDefaults, withSources } from '../engine/sources.js'
import { type StandInRight, seatsWaiting, standsForOf, withStanding } from '../engine/standing.js'
import { mayRead } from '../engine/status.js'
import { INSTANCE_STARTED, INSTANCE_SUBMITTED } from '../engine/submission.js'
import { TEAM_CHANGE_TYPE, teamsOf } from '../engine/teams.js'
import {
  flowOf,
  isConfigChange,
  TIMELINE_KINDS,
  type TimelineEntry,
  type TimelineFilter,
  type TimelineKind,
  timeline,
  timelineFor,
} from '../engine/timeline.js'
import { EVENT_UNDONE } from '../engine/undo.js'
import { rebindDraft } from '../engine/version.js'
import { mountAbsences } from './absences.js'
import { mountAccess } from './access.js'
import { mountAdmin } from './admin.js'
import { isAgentKey, mountAgentGate, mountAgents, principalOfKey, withAgents } from './agents.js'
import {
  type BoardReader,
  listSubmissions,
  readBoardQuery,
  readFlowBoard,
  readOpenWork,
} from './board.js'
import { mountBulk } from './bulk.js'
import { mountCheck } from './check.js'
import {
  type CountedInstance,
  commentCounts,
  markSeen,
  type OpenInstance,
  personSource,
  readConversation,
  readReaders,
} from './comments.js'
import { type Config, issuerUrl, listenAddress, publicIssuerUrl } from './config.js'
import { connectionsOf, instanceCalls, requeueCall } from './connections.js'
import { readConnectors } from './connectors.js'
import { decryptToken, encryptToken, validEncryptionKey } from './crypto.js'
import {
  type AppendBasis,
  appendOperation,
  appendOperations,
  basisOf,
  clearedSeedIds,
  createBrowserSession,
  createOidcAttempt,
  createPool,
  draftSavedBy,
  flowExists,
  grantsOfCaller,
  grantsOfFlow,
  groupMembersFromPrincipals,
  type InboxRow,
  type InboxTab,
  isClearedSeedRecord,
  isRestrictedMail,
  listFlowSummaries,
  listPrincipals,
  type Principal,
  principalById,
  readConcerned,
  readDisplayNames,
  readEventByOperation,
  readFlowProjection,
  readHead,
  readInboxRows,
  readInstanceMail,
  readLog,
  readLogOf,
  readNewestVersion,
  readSentMail,
  readTeamMembers,
  readUnroutableRows,
  requeueMail,
  revokeSession,
  type SessionRow,
  StaleBasis,
  saveDraft,
  savedCopy,
  sessionById,
  settleDraft,
  takeOidcAttempt,
  touchSession,
  upsertBearerSession,
  upsertPrincipal,
} from './db.js'
import { mountDelivery } from './delivery.js'
import { demoPeople, mountDemoSignIn, mountKeyLink } from './demoSignIn.js'
import {
  checkIdentityProvider,
  claimStore,
  createDirectoryUser,
  DirectoryAddressRefused,
  DirectoryUserExistsError,
  directoryGroupMembers,
  directoryUser,
  disableDirectoryUser,
  isDemo,
  listDirectoryGroups,
  listDirectoryUsers,
  releaseDirectoryPool,
  signInGroups,
  useDirectoryPool,
} from './directory.js'
import { type Door, refusalOf } from './door.js'
import { maxFileBytes, mountFiles, readStoredFiles } from './files.js'
import { readFont } from './fonts.js'
import { mountDemoLimit, mountGuard, ownOrigin, readJson } from './guard.js'
import { newOperationId } from './ids.js'
import { mountInbox } from './inbox.js'
import {
  grantsFor,
  type IntentResult,
  refusedToAgent,
  resolveClientOperation,
  resolverFor,
} from './intents.js'
import { endIdpSession, oidcConfiguration, principalFromToken, tokenExpiry } from './keycloak.js'
import { mountWriteLimit } from './limits.js'
import { siteOf, templateCatalog } from './mail.js'
import { mountMcp } from './mcp.js'
import { mountNotifications, peopleToTell } from './notifications.js'
import { exportSubmissions, readFlowPerformance, readPeriodQuery } from './performance.js'
import { readerOf } from './reader.js'
import {
  attachRealtime,
  createHub,
  followLog,
  type Hub,
  INBOX_CHANGED,
  RECHECK_MS,
  type Scope,
} from './realtime.js'
import { mountReports } from './reports.js'
import {
  formsKnownTo,
  mountRequestNumbers,
  readNumbers,
  readRequests,
  requestId,
} from './requests.js'
import { mountSearch } from './search.js'
import { sessionExtras } from './session.js'
import { isRead, readSources, runRead } from './sources.js'
import { type AwayNote, awayNotes, groupsOfPeople, rightsNow, standInRows } from './standing.js'
import { mountInterface } from './static.js'
import { DeprovisionRefused, deprovisionPrincipal, directoryFor } from './sync.js'
import { versionLine } from './version.js'
import { mountViews } from './views.js'

/** The injected sources of a server-created operation (I6, ADR 0004). */
const operationDeps: OperationDeps = { clock: () => Date.now(), ids: () => newOperationId() }

/**
 * The undo period of a flow that does not set one (WF-5, S13, S16): 24 hours,
 * the server default that `undoHours` overrides.
 */
const DEFAULT_UNDO_HOURS = 24

/** One hour in milliseconds, the unit that the engine's undo period takes. */
const HOUR_MS = 3_600_000

/**
 * The scopes that let a principal read a flow (#220). `flow.read` reads the
 * published definition, `flow.edit` and `flow.build` read the draft, and
 * `instance.start` reads the published definition to start an instance. The
 * engine's `*` resource covers every flow, so an administrator's wildcard
 * grant lists and reads them all.
 */
const FLOW_READ_SCOPES = ['flow.read', 'flow.edit', 'flow.build', 'instance.start'] as const

/**
 * The intents whose resolution routes a step and so reads the directory
 * (AS-1, AS-4): a submit, a completion, a decision and a send back resolve the entered
 * step's targets; a start resolves the starter only.
 */
const ROUTING_INTENTS: ReadonlySet<string> = new Set([
  INSTANCE_SUBMITTED,
  STEP_COMPLETED,
  STEP_SENT_BACK,
  STEP_CLAIMED,
  STEP_DECIDED,
  // A comment routes nothing, but who reads it follows the live teams and groups (VT-8, AS-4).
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  // A reminder routes nothing either, and it goes to the people of now (VT-13, AS-4).
  TASK_REMINDED,
  // A prepared decision is for a person who can take the task now (AG-4, AS-4).
  TASK_PREPARED,
  PREPARED_DISMISSED,
])

/** The intents of the conversation (VT-8). */
const COMMENT_TYPES: ReadonlySet<string> = new Set([COMMENT_ADDED, COMMENT_CORRECTED])

/** How often one request decides again after another action on the instance landed first (I5). */
const MAX_APPEND_ATTEMPTS = 25

/** The running HTTP server and the way to drain it (DE-3). */
/** The public client of the realm that the CLI signs in with (#258, DX-3): deploy/keycloak/realms. */
const CLI_CLIENT_ID = 'coforms-cli'

export type ServedHttp = {
  readonly port: number
  readonly close: () => Promise<void>
}

/** One authenticated request: the principal and the session row behind it. */
type Auth =
  | { readonly kind: 'bearer'; readonly principal: Principal; readonly session: SessionRow }
  | { readonly kind: 'cookie'; readonly principal: Principal; readonly session: SessionRow }
  // The key of an agent opens no session (AG-1): the principal carries the agent.
  | { readonly kind: 'agent'; readonly principal: Principal }

/** Build the HTTP application for one configuration and one pool. */
export function createApp(config: Config, pool: Pool, hub: Hub = createHub()): Hono {
  const app = new Hono()
  mountRequestNumbers(app, pool, async (headers) => {
    return (await authenticateHeaders(headers, pool, config, { touch: false }))?.principal
  })
  mountGuard(app, maxFileBytes(config))
  mountWriteLimit(app, config.limits)
  mountAgentGate(app, pool, config)
  if (isDemo(config)) {
    useDirectoryPool(config, pool)
    mountDemoLimit(app, pool)
  }
  // A rule that gives no answer leaves no form to show (#296): the read, the
  // PDF and the dry run name the rule. A write is refused in the engine.
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse()
    const refusal = refusalOf(error)
    if (refusal !== undefined) return c.json(refusal.body, refusal.status)
    console.error(error)
    return c.text('Internal Server Error', 500)
  })

  // Issue #260, RT-1, RT-2, I8: the realtime hub reads who a connection is
  // and what it may read through the same authentication and reads as the
  // routes, so no subscription bypasses `mayRead`.
  hub.configure({
    authenticate: async (headers) => {
      // A browser sends the cookie with a WebSocket of another page of the
      // same site too, and no CSRF token goes with one.
      if (!ownOrigin(headers, config.publicUrl)) return undefined
      // An open connection is no use of the session, or it would never idle out (ID-5).
      const auth = await authenticateHeaders(headers, pool, config, { touch: false })
      // An agent reads again. The open channel is for the pages of people (AG-1).
      return auth?.kind === 'agent' ? undefined : auth?.principal
    },
    authorize: async (principal, scope) => {
      if ('person' in scope) return scope.person === principal.id ? 'ok' : 'refused'
      const log = await readLog(pool)
      const grants = grantsFor(log, principal)
      if ('flow' in scope) return mayReadFlow(grants, scope.flow) ? 'ok' : 'refused'
      const instance = instanceOf(log, scope.instance)
      if (instance === undefined) return 'missing'
      const published = publishedByHash(log, instance.definitionVersion)
      if (published === undefined) return 'missing'
      const { definition } = published
      const standing = await rightsNow(pool, log, Date.now(), principal.id)
      const own = withStanding(instance, instance.flow, definition, standing)
      const readable = mayRead(principal.id, own, { flow: instance.flow, definition, log, grants })
      return readable ? 'ok' : 'refused'
    },
    receives: async (principal, event) => {
      const log = await readLog(pool)
      const grants = grantsFor(log, principal)
      const recorded = log.filter((entry) => entry.seq === event.seq)
      const standing = await rightsNow(pool, log, Date.now(), principal.id)
      const own = standsOn(log, standing)
      return readableEvents(recorded, principal.id, log, grants, own).length > 0
    },
    concerns: async (event) => [
      ...(await readConcerned(pool, event)),
      ...(await peopleToTell(pool, event as Event)),
    ],
    head: () => readHead(pool),
  })

  // The Server-Sent Events fallback (RT-1, ADR 0006): one scope per stream,
  // authorized when the stream opens (I8); `welcome`, then every change and
  // presence of the scope, as the WebSocket channel sends them.
  app.get('/api/v1/realtime/events', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const instance = nonEmpty(c.req.query('instance'))
    const flow = nonEmpty(c.req.query('flow'))
    const mine = c.req.query('person') === 'me' && instance === undefined && flow === undefined
    const scope: Scope | undefined = mine
      ? { person: auth.principal.id }
      : instance !== undefined && flow === undefined
        ? { instance }
        : flow !== undefined && instance === undefined
          ? { flow }
          : undefined
    if (scope === undefined) {
      return c.json(
        { error: 'the stream names one instance, one flow, or yourself as person me' },
        400
      )
    }
    const decision = await hub.deps().authorize(auth.principal, scope)
    if (decision === 'missing') return c.json({ error: 'not found' }, 404)
    if (decision === 'refused') return c.json({ error: 'not readable' }, 403)
    const head = await hub.deps().head()
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'welcome',
        data: JSON.stringify({
          type: 'welcome',
          protocol: 1,
          principal: auth.principal,
          seq: head,
        }),
      })
      const off = hub.subscribe(
        scope,
        (message) => {
          void stream.writeSSE({ event: message.type, data: JSON.stringify(message) })
        },
        auth.principal
      )
      const keepAlive = setInterval(() => {
        void stream.writeSSE({ event: 'ping', data: '{"type":"ping"}' })
      }, 25_000)
      await new Promise<void>((resolve) => {
        const end = (): void => {
          clearInterval(keepAlive)
          clearInterval(rechecking)
          off()
          resolve()
        }
        // The stream ends with the session or the right to read the scope (ID-5, I8).
        const still = async (): Promise<boolean> => {
          const person = await hub.deps().authenticate(c.req.raw.headers)
          if (person?.id !== auth.principal.id) return false
          return (await hub.deps().authorize(person, scope)) === 'ok'
        }
        const rechecking = setInterval(() => {
          still().then(
            (allowed) => {
              if (!allowed) end()
            },
            // A read that fails decides nothing; the next round asks again.
            () => undefined
          )
        }, RECHECK_MS)
        stream.onAbort(end)
      })
    })
  })

  app.get('/healthz', (c) => c.json({ status: 'ok' }))

  app.get('/readyz', async (c) => {
    try {
      await pool.query('select 1')
      await checkIdentityProvider(config)
      return c.json({ status: 'ready' })
    } catch (error) {
      return c.json({ status: 'not ready', error: messageOf(error) }, 503)
    }
  })

  app.get('/version', (c) => c.text(versionLine()))

  // Issue #224: the app and the API share one origin. The interface is
  // registered before the API routes, so `/app/*` and `/client/*` never cover
  // `/api/v1`, `/healthz`, `/readyz` or `/version`.
  mountMcp(app, {
    api: app,
    publicUrl: config.publicUrl,
    keyWorks: async (key) => (await principalOfKey(pool, config, key)) !== undefined,
  })
  mountKeyLink(app, config)
  mountInterface(app)

  /** One session as `GET /api/v1/session` and the demo switch answer it. */
  const sessionBody = async (
    caller: Principal,
    session: Pick<SessionRow, 'expiresAt' | 'csrfToken'>
  ) => {
    const { agent, ...principal } = caller
    // The grants that apply to the principal (AC-1, DF-5, #264), so the
    // builder knows which controls the server would refuse (I8).
    const grants = await grantsOfCaller(pool, caller)
    return {
      principal,
      ...(agent === undefined ? {} : { agent }),
      grants,
      ...(await sessionExtras(pool, config, caller, grants)),
      expiresAt: session.expiresAt,
      csrfToken: session.csrfToken,
      ...(isDemo(config)
        ? { demo: true, ...(agent === undefined ? { people: await demoPeople(config) } : {}) }
        : {}),
    }
  }

  app.get('/api/v1/session', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const { principal } = auth
    // The end of a key stands where a session ends, and there is no CSRF token to send.
    const session =
      auth.kind === 'agent'
        ? { expiresAt: principal.agent?.expiresAt ?? 0, csrfToken: '' }
        : auth.session
    return c.json(await sessionBody(principal, session))
  })

  // Issue #291, ID-7: the sign-in page of a demo server and the choice of a
  // person. Its routes come before the ones of Keycloak below.
  mountDemoSignIn(app, config, pool, {
    session: async (c) => {
      const auth = await authenticateCookie(c.req.raw.headers, pool, config)
      return auth === undefined || auth.kind === 'agent' ? undefined : auth.session
    },
    answer: async (c, session) => {
      const principal = await principalById(pool, session.principalId)
      if (principal === undefined) return unauthorized(c)
      return c.json(await sessionBody(principal, session))
    },
    returnTo: safeReturnTo,
  })

  app.post('/api/v1/auth/logout', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined || auth.kind === 'agent') return unauthorized(c)
    if (auth.kind === 'cookie' && c.req.header('x-csrf-token') !== auth.session.csrfToken) {
      return c.json({ error: 'the CSRF token is missing or invalid' }, 403)
    }
    const revoked = await revokeSession(pool, auth.session.id, Date.now())
    deleteCookie(c, config.session.cookieName, { path: '/' })
    const refreshToken = decryptStoredRefreshToken(config, revoked?.refreshToken)
    if (refreshToken !== undefined) await endIdpSession(config, refreshToken)
    return c.body(null, 204)
  })

  // Issue #258, DX-3, S01: the CLI signs in through the identity provider's
  // device authorization flow. The answer is public, because a sign-in has
  // no credential yet, and it names no secret: the CLI client is a public
  // client of the realm.
  app.get('/api/v1/auth/cli', (c) => {
    const issuer = publicIssuerUrl(config)
    return c.json({
      clientId: CLI_CLIENT_ID,
      deviceAuthorizationEndpoint: `${issuer}/protocol/openid-connect/auth/device`,
      tokenEndpoint: `${issuer}/protocol/openid-connect/token`,
    })
  })

  app.get('/api/v1/auth/login', async (c) => {
    const state = randomState()
    const codeVerifier = randomPKCECodeVerifier()
    const challenge = await calculatePKCECodeChallenge(codeVerifier)
    const now = Date.now()
    const returnTo = safeReturnTo(c.req.query('returnTo'))
    await createOidcAttempt(pool, {
      state,
      codeVerifier,
      returnTo,
      at: now,
      expiresAt: now + 10 * 60_000,
    })
    const configuration = await oidcConfiguration(config)
    const url = buildAuthorizationUrl(configuration, {
      redirect_uri: callbackUrl(config),
      response_type: 'code',
      scope: 'openid profile email',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    })
    return c.redirect(url.toString())
  })

  app.get('/api/v1/auth/callback', async (c) => {
    const code = c.req.query('code')
    const state = c.req.query('state')
    // A person who comes back from the provider reads a page, a client a reason.
    const reads = c.req.header('accept')?.includes('text/html') === true
    const refuse = (problem: 'failed' | 'expired', error: string, status: 400 | 401) =>
      reads ? c.redirect(`/sign-in?problem=${problem}`, 303) : c.json({ error }, status)
    if (code === undefined || state === undefined) {
      return refuse('failed', 'the callback carries no code or state', 400)
    }
    const attempt = await takeOidcAttempt(pool, state)
    if (attempt === undefined) {
      return refuse('expired', 'the sign-in attempt is unknown or expired', 401)
    }
    try {
      const configuration = await oidcConfiguration(config)
      // #224: the authorization response carries parameters beyond code and
      // state (iss, session_state). The code grant validates them, so the
      // callback URL keeps every parameter the request arrived with.
      const currentUrl = new URL(callbackUrl(config))
      for (const [name, value] of new URL(c.req.url).searchParams) {
        currentUrl.searchParams.set(name, value)
      }
      const tokens = await authorizationCodeGrant(configuration, currentUrl, {
        expectedState: state,
        pkceCodeVerifier: attempt.codeVerifier,
        idTokenExpected: true,
      })
      const claims = tokens.claims()
      const subject = claims?.sub
      if (subject === undefined) throw new Error('the identity provider returned no subject')
      const email = typeof claims?.email === 'string' ? claims.email : undefined
      const principal: Principal = {
        id: subject,
        displayName:
          (typeof claims?.name === 'string' && claims.name) ||
          (typeof claims?.preferred_username === 'string' && claims.preferred_username) ||
          email ||
          subject,
        ...(email === undefined ? {} : { email }),
        groups: await signInGroups(config, subject),
      }
      await upsertPrincipal(pool, principal)
      const now = Date.now()
      // #218: the refresh token is encrypted at rest and only logout decrypts
      // it. An installation without a valid key stores no refresh token, so
      // logout ends the local session and skips the identity provider.
      const refreshToken =
        typeof tokens.refresh_token === 'string'
          ? encryptStoredRefreshToken(config, tokens.refresh_token)
          : undefined
      const session = await createBrowserSession(pool, {
        principalId: principal.id,
        at: now,
        expiresAt: now + config.session.absoluteHours * 3_600_000,
        ...(refreshToken === undefined ? {} : { refreshToken }),
      })
      setCookie(c, config.session.cookieName, session.id, {
        httpOnly: true,
        secure: config.publicUrl.startsWith('https://'),
        sameSite: 'Lax',
        path: '/',
        maxAge: config.session.absoluteHours * 3600,
      })
      return c.redirect(attempt.returnTo)
    } catch (error) {
      return refuse('failed', `the sign-in could not be completed: ${messageOf(error)}`, 401)
    }
  })

  // Issue #252, ID-6, AS-1, I8: the directory groups and their members. The
  // read is the administrator surface, so it requires `org.grants` on the
  // organization exactly as the user list does. A group target names the id
  // that this read lists (I10).
  // Issue #267, ID-5, ID-6, I8, I14, WF-5: an administrator deprovisions one
  // directory user. The account is disabled in the identity provider first,
  // so it signs in no more; then the engine releases every task the person
  // holds with the reason and records the account, in one transaction. The
  // scope is checked before the directory is touched (I8).
  app.post('/api/v1/admin/users/:id/deprovision', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'the principal may not deprovision a directory user' }, 403)
    }
    const id = c.req.param('id')
    const user = await directoryUser(config, id)
    if (user === undefined && (await principalById(pool, id)) === undefined) {
      return c.json({ error: `neither the directory nor the log knows ${id}` }, 404)
    }
    // The refusal comes before the directory is touched (I8).
    const log = await readLog(pool)
    const held = grantsOf(log)
    const gone = deprovisionedOf(log)
    if (hasAdministrator(held, gone) && !hasAdministrator(held, new Set([...gone, id]))) {
      return c.json({ error: 'at least one administrator must remain' }, 409)
    }
    if (user !== undefined) await disableDirectoryUser(config, id)
    try {
      const outcome = await deprovisionPrincipal(pool, config, id, Date.now(), {
        actor: auth.principal.id,
        grants,
      })
      // An open page of theirs reads again and learns that its session ended, and
      // not only when its connection proves itself the next time (ID-5).
      hub.tell(id, { seq: await hub.deps().head(), eventType: INBOX_CHANGED })
      return c.json(outcome)
    } catch (error) {
      if (error instanceof DeprovisionRefused) return c.json({ error: error.message }, 403)
      throw error
    }
  })

  // Issue #269, SE-2, I8: the email templates with their variables and a
  // preview, for an administrator (org.grants). The templates are code; the
  // page reads what each one says before a message goes out.
  app.get('/api/v1/admin/templates', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'reading the templates requires the scope org.grants on org' }, 403)
    }
    return c.json(templateCatalog(siteOf(config)))
  })

  app.get('/api/v1/admin/groups', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'the principal may not read the directory' }, 403)
    }
    return c.json(await listDirectoryGroups(config))
  })

  // The teams and their members (AS-6, AS-4, #256): a projection of the log
  // that any signed-in principal may read, because a target names a team by
  // its name and the builder offers them. The write path is a
  // `config.team.changed@1` intent on `POST /api/v1/operations`.
  app.get('/api/v1/teams', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const log = await readLog(pool)
    return c.json(teamsOf(log).map((team) => ({ name: team.name, members: [...team.members] })))
  })

  app.get('/api/v1/admin/users', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'the principal may not read the directory' }, 403)
    }
    const [users, work] = await Promise.all([listDirectoryUsers(config), readOpenWork(pool)])
    return c.json(users.map((user) => ({ ...user, holding: 0, waiting: 0, ...work.get(user.id) })))
  })

  // Issue #228, ID-6, DE-1, ADR 0012: an administrator creates a local user
  // with a generated temporary password. Keycloak owns the credential; coforms
  // returns the password once and stores and logs it never. An invite needs a
  // mail transport that this slice does not configure (SE-1, SE-2), so it
  // answers 409 and creates nothing.
  app.post('/api/v1/admin/users', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const body = await readJsonObject(c)
    const input = body === undefined ? undefined : readCreateUser(body)
    if (input === undefined) {
      return c.json(
        { error: 'the body needs an email, a display name and sendInvite', code: 'invalid-user' },
        400
      )
    }
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'the principal may not create a directory user' }, 403)
    }
    if (input.sendInvite) {
      return c.json(
        { error: 'the mail transport is not configured', code: 'mail-not-configured' },
        409
      )
    }
    try {
      const created = await createDirectoryUser(config, {
        email: input.email,
        displayName: input.displayName,
        ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
      })
      return c.json(
        {
          id: created.id,
          displayName: input.displayName,
          email: input.email,
          status: 'active',
          groups: [],
          temporaryPassword: created.temporaryPassword,
          ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
        },
        201
      )
    } catch (error) {
      if (error instanceof DirectoryAddressRefused) {
        return c.json({ error: error.message, code: 'invalid-user' }, 400)
      }
      if (error instanceof DirectoryUserExistsError) {
        return c.json(
          { error: `the directory already holds ${input.email}`, code: 'email-exists' },
          409
        )
      }
      throw error
    }
  })

  app.get('/api/v1/flows', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    const summaries = await listFlowSummaries(pool)
    // A cleared seed flow is absent from the projection already; the seed
    // record check keeps the list honest even if a read races a clear (DE-4).
    const cleared = await clearedSeedIds(pool, 'flow')
    return c.json(
      summaries
        .filter((summary) => !cleared.has(summary.slug))
        .filter((summary) => mayReadFlow(grants, summary.slug))
        .map((summary) => ({
          ...summary,
          mayStart:
            summary.publishedVersion !== undefined &&
            authorize(grants, 'instance.start', `flow:${summary.slug}`),
        }))
    )
  })

  app.post('/api/v1/flows', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const body = await readJsonObject(c)
    const input = body === undefined ? undefined : readCreateFlow(body)
    if (input === undefined) {
      return c.json({ error: 'the body needs a slug and an optional title' }, 400)
    }
    const grants = await grantsOfCaller(pool, auth.principal)
    const resource = `flow:${input.slug}`
    if (!authorize(grants, 'flow.build', resource)) {
      return c.json({ error: `creating a flow requires the scope flow.build on ${resource}` }, 403)
    }
    const taken = () =>
      c.json(
        { error: `a flow with the slug ${input.slug} already exists`, code: 'slug-exists' },
        409
      )
    if (await flowExists(pool, input.slug)) return taken()
    const pushed = push(
      createFlow(input.slug),
      STARTER_DEFINITION,
      operationDeps,
      auth.principal.id,
      grants
    )
    const flow = { slug: input.slug, seq: 0 }
    const { principal } = auth
    if (!(await appendedOn(pool, through(principal, pushed.operation), { flow }))) return taken()
    if (input.title !== undefined) {
      const titled = changeTitle(input.slug, input.title, operationDeps, principal.id)
      await appendOperation(pool, through(principal, titled))
    }
    return c.json(
      { slug: input.slug, version: 1, definition: pushed.flow.draft ?? STARTER_DEFINITION },
      201
    )
  })

  // The title is configuration beside the definition (#220, I14): a rename
  // moves no draft version and publishes nothing.
  app.put('/api/v1/flows/:slug/title', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const title = readTitle((await readJsonObject(c))?.title)
    if (title === undefined) {
      return c.json({ error: `the body needs a title of 1 to ${MAX_TITLE} characters` }, 400)
    }
    const slug = c.req.param('slug')
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!mayRename(grants, slug)) {
      return c.json({ error: `renaming a flow requires the scope flow.edit on flow:${slug}` }, 403)
    }
    const stored = await readFlowProjection(pool, slug)
    if (stored === undefined) {
      return c.json({ error: `there is no flow with the slug ${slug}` }, 404)
    }
    if (stored.title !== title) {
      await appendOperation(pool, renameFlow(slug, title, operationDeps, auth.principal.id, grants))
    }
    return c.json({ slug, title })
  })

  app.get('/api/v1/flows/:slug/draft', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!mayReadDraft(grants, slug)) {
      return c.json({ error: `reading the draft requires a flow scope on flow:${slug}` }, 403)
    }
    const stored = await readFlowProjection(pool, slug)
    if (stored === undefined || stored.flow.draft === undefined) {
      return c.json({ error: `no flow with the slug ${slug} has a draft` }, 404)
    }
    // The read names the hash of the draft, so a write can name the copy it
    // is based on and merge with a write made beside it (DF-3, S03, #264).
    return c.json({
      slug,
      version: stored.draftVersion,
      draftHash: contentHash(stored.flow.draft),
      definition: stored.flow.draft,
      savedBy: await draftSavedBy(pool, slug),
    })
  })

  app.put('/api/v1/flows/:slug/draft', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const body = await readJsonObject(c)
    const input = body === undefined ? undefined : readDraftWrite(body)
    if (input === undefined) {
      return c.json({ error: 'the body needs a version and a definition' }, 400)
    }
    let definition: FlowDefinition
    try {
      definition = compileRules(parse(JSON.stringify(input.definition)))
    } catch (error) {
      return c.json(
        { error: `the definition is not valid: ${messageOf(error)}`, code: 'invalid-definition' },
        422
      )
    }
    const slug = c.req.param('slug')
    const head = await readHead(pool)
    const stored = await readFlowProjection(pool, slug)
    if (stored === undefined) {
      return c.json({ error: `there is no flow with the slug ${slug}` }, 404)
    }
    if (input.version !== stored.draftVersion) {
      return c.json(
        {
          error: `the draft version is ${stored.draftVersion}; ${input.version} is stale`,
          code: 'version-stale',
        },
        409
      )
    }
    // Two people edit the draft at the same time and nobody is blocked (DF-3,
    // S03, #264): a write that names the draft it was based on merges with
    // the draft another write left since. The engine merges three ways; a
    // place both changed differently is a conflict the writer decides (A1).
    const current = stored.flow.draft
    if (
      input.baseHash !== undefined &&
      current !== undefined &&
      input.baseHash !== contentHash(current)
    ) {
      const base =
        (await savedCopy(pool, slug, input.baseHash)) ??
        definitionByHash(await readLog(pool), slug, input.baseHash)
      if (base === undefined) {
        return c.json(
          {
            error: `the draft moved on since the copy ${input.baseHash} was read`,
            code: 'version-stale',
          },
          409
        )
      }
      const merged = mergeDefinitions(base, definition, current)
      if (merged.definition === undefined) {
        const paths = merged.conflicts.map((conflict) => conflict.path).join(', ')
        return c.json(
          {
            error: `the draft changed at the same places since it was read: ${paths}`,
            code: 'version-stale',
            conflicts: merged.conflicts,
          },
          409
        )
      }
      try {
        definition = compileRules(parse(JSON.stringify(merged.definition)))
      } catch (error) {
        return c.json(
          {
            error: `the merged draft is not valid: ${messageOf(error)}`,
            code: 'version-stale',
          },
          409
        )
      }
    }
    const grants = await grantsOfCaller(pool, auth.principal)
    const changes = changesForPush(stored.flow, definition)
    if (!changeAllowed(grants, slug, changes)) {
      return c.json({ error: refusalFor(slug, changes) }, 403)
    }
    const pushed = push(stored.flow, definition, operationDeps, auth.principal.id, grants)
    const basis = {
      slug,
      seq: head,
      ...(current === undefined ? {} : { draftHash: contentHash(current) }),
    }
    // A save of the builder waits beside the log until its author pauses (ADR
    // 0022); any other write is one change on the log at once. A save that
    // changes nothing writes nothing.
    // What an agent writes goes there too, because a waiting save names only a person (AG-2).
    const written =
      !input.autosave || auth.principal.agent !== undefined
        ? await appendedOn(pool, through(auth.principal, pushed.operation), { flow: basis })
        : basis.draftHash === contentHash(pushed.flow.draft ?? definition) ||
          (await savedOn(pool, pushed.operation, basis))
    if (!written) return flowMoved(c, slug)
    // The write answers the field-level changes it made, with their paths, so
    // the builder shows what changed (DF-3, DF-6, #256), and the hash of the
    // draft it left, so the next write names its base (S03).
    const draft = pushed.flow.draft ?? definition
    return c.json({
      slug,
      version: stored.draftVersion,
      draftHash: contentHash(draft),
      definition: draft,
      changes,
    })
  })

  // Issue #264, DR-1, DR-3, DR-4, DR-5, DR-6, I7, I8: a dry run of a version
  // or the draft. The engine routes, resolves and previews; the route reads
  // the definition, the directory and the grants, writes nothing of the run,
  // and records only an impersonated run (DR-5, I14).
  app.post('/api/v1/flows/:slug/dry-run', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const slug = c.req.param('slug')
    const body = await readJsonObject(c)
    if (body === undefined || !isRecord(body.data)) {
      return c.json({ error: 'the body needs the data of the request form' }, 400)
    }
    const requested = body.version ?? 'draft'
    const versionValue: number | 'draft' =
      requested === 'draft'
        ? 'draft'
        : typeof requested === 'number'
          ? requested
          : typeof requested === 'string' && /^[1-9][0-9]*$/.test(requested)
            ? Number(requested)
            : Number.NaN
    if (versionValue !== 'draft' && (!Number.isInteger(versionValue) || versionValue < 1)) {
      return c.json({ error: 'version is a published version number or draft' }, 400)
    }
    const advance = body.advanceMinutes ?? 0
    if (typeof advance !== 'number' || !Number.isInteger(advance) || advance < 0) {
      return c.json({ error: 'advanceMinutes must be a non-negative integer' }, 400)
    }
    const grants = await grantsOfCaller(pool, auth.principal)
    const resource = `flow:${slug}`
    if (
      !['flow.dryrun', 'flow.edit', 'flow.build'].some((scope) =>
        authorize(grants, scope, resource)
      )
    ) {
      return c.json(
        { error: `a dry run requires flow.dryrun, flow.edit or flow.build on ${resource}` },
        403
      )
    }
    const as = nonEmpty(typeof body.as === 'string' ? body.as : undefined)
    if (
      as !== undefined &&
      as !== auth.principal.id &&
      !authorize(grants, 'org.impersonate', 'org')
    ) {
      return c.json(
        { error: 'running as another person requires org.impersonate on org (DR-5)' },
        403
      )
    }
    let definition: FlowDefinition
    if (versionValue === 'draft') {
      // What a person tries is a draft that the log holds (ADR 0022, I14).
      await settleDraft(pool, slug)
      const stored = await readFlowProjection(pool, slug)
      if (stored === undefined || stored.flow.draft === undefined) {
        return c.json({ error: `no flow with the slug ${slug} has a draft` }, 404)
      }
      definition = stored.flow.draft
    } else {
      const published = publishedVersion(await readLog(pool), slug, versionValue)
      if (published === undefined) {
        return c.json({ error: `the flow ${slug} has no published version ${versionValue}` }, 404)
      }
      definition = published.definition
    }
    const actor = as ?? auth.principal.id
    const log = await readLog(pool)
    // Reads run as they would for the person (DR-2); writes are only captured.
    const connectors = await readConnectors(pool)
    const sources = await readSources(pool, config, definition.steps[0], {
      user: actor,
    })
    const data = body.data as Record<string, JsonValue>
    const teamMembers = await teamMembersFor(pool, log)
    // A dry run resolves the live targets through the directory, like a live
    // run (AS-4); when the identity provider cannot be reached it answers
    // from the membership the profile cache recorded at the last sign-in or
    // sync (ID-5), with nobody deprovisioned and no manager known, so a
    // rehearsal never depends on the directory being up.
    const groupMembers = await groupMembersFor(config, definition).catch(() =>
      groupMembersFromPrincipals(pool)
    )
    const directory = await directoryFor(config, log, [actor]).catch(() => ({}))
    const now = Date.now()
    const owner = flowOwner(log, slug)
    const { reads, ...result } = dryRun({
      sources,
      flow: slug,
      awayAt: (at) => awayAt(log, at),
      ...(owner === undefined ? {} : { owner }),
      isRead: (name) => isRead(connectors, name),
      definition,
      data,
      actor,
      // A target that names a field sees the read default, as at a start.
      resolve: resolverFor(
        actor,
        { ...sourcedDefaults(definition.steps[0], sources), ...data },
        teamMembers,
        groupMembers,
        directory
      ),
      now,
      advanceMs: advance * 60_000,
    })
    if (as !== undefined && as !== auth.principal.id) {
      // The log records each impersonated run (DR-5, I14); nothing else of
      // the run is stored (DR-6).
      await appendOperation(
        pool,
        createOperation(
          'dryrun.ran@1',
          { flow: slug, version: String(versionValue), as },
          operationDeps,
          auth.principal.id
        )
      )
    }
    const ran = await Promise.all(
      reads.map(async (read) => ({
        ...read,
        outcome: await runRead(pool, config, connectors, read),
      }))
    )
    const named = [
      actor,
      ...result.assignees.flatMap((assignee) => assignee.members),
      ...(result.away ?? []).flatMap(({ person, standIn }) => [person, standIn]),
    ]
    return c.json({
      flow: slug,
      version: String(versionValue),
      actor,
      now,
      reads: ran,
      ...result,
      // Who runs it may read no directory, and an id tells them nothing (ID-4).
      names: Object.fromEntries(await readDisplayNames(pool, [...new Set(named)])),
    })
  })

  app.post('/api/v1/flows/:slug/publish', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const body = await readJsonObject(c)
    const input = body === undefined ? undefined : readPublish(body)
    if (input === undefined) {
      return c.json({ error: 'the body needs a version' }, 400)
    }
    const slug = c.req.param('slug')
    const head = await readHead(pool)
    const stored = await readFlowProjection(pool, slug)
    if (stored === undefined || stored.flow.draft === undefined) {
      return c.json({ error: `no flow with the slug ${slug} has a draft` }, 404)
    }
    if (input.version !== stored.draftVersion) {
      return c.json(
        {
          error: `the draft version is ${stored.draftVersion}; ${input.version} is stale`,
          code: 'version-stale',
        },
        409
      )
    }
    const grants = await grantsOfCaller(pool, auth.principal)
    const changes = changesForPublish(stored.flow)
    if (!changeAllowed(grants, slug, changes)) {
      return c.json({ error: refusalFor(slug, changes) }, 403)
    }
    const published = publish(stored.flow, operationDeps, auth.principal.id, grants)
    const draftHash = contentHash(stored.flow.draft)
    if (!(await appendedOn(pool, published.operation, { flow: { slug, seq: head, draftHash } }))) {
      return flowMoved(c, slug)
    }
    const version = published.flow.versions[published.flow.versions.length - 1]
    return c.json({
      slug,
      version: version.version,
      contentHash: version.contentHash,
      definition: version.definition,
    })
  })

  app.get('/api/v1/flows/:slug', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!mayReadFlow(grants, slug)) {
      return c.json({ error: `reading the flow requires a scope on flow:${slug}` }, 403)
    }
    // The newest publication, or the version the query names (DF-6, S15,
    // #258), so a diff between two published versions reads both.
    const requested = nonEmpty(c.req.query('version'))
    const number = requested === undefined ? undefined : Number(requested)
    if (number !== undefined && (!Number.isInteger(number) || number < 1)) {
      return c.json({ error: 'version must be a positive integer' }, 400)
    }
    const log = await readLog(pool)
    const published =
      number === undefined ? publishedFlow(log, slug) : publishedVersion(log, slug, number)
    if (published === undefined || (await readFlowProjection(pool, slug)) === undefined) {
      return c.json(
        {
          error:
            number === undefined
              ? `no published flow has the slug ${slug}`
              : `the flow ${slug} has no published version ${number}`,
        },
        404
      )
    }
    // The start form of the newest version shows what its reads answer now
    // (FM-6). The record names no instance, because none exists yet.
    const sources =
      number === undefined
        ? await readSources(pool, config, published.definition.steps[0], {
            user: auth.principal.id,
          })
        : {}
    return c.json({
      slug,
      version: published.version,
      contentHash: published.contentHash,
      definition: published.definition,
      ...(Object.keys(sources).length === 0
        ? {}
        : { form: formSources(published.definition, sources) }),
    })
  })

  // Issue #264, DF-6, S03, S04, I8, I14: the attributed difference between
  // two points of a flow's history. The engine reads it from the log; the
  // route only parses the points and authorizes the read: a version needs a
  // flow read scope, the draft a draft scope.
  app.get('/api/v1/flows/:slug/diff', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!mayReadFlow(grants, slug)) {
      return c.json({ error: `reading the flow requires a scope on flow:${slug}` }, 403)
    }
    const from = versionRefOf(c.req.query('from'))
    const toRef = versionRefOf(c.req.query('to'))
    if (from === null || toRef === null) {
      return c.json({ error: 'a point is a positive version number or draft' }, 400)
    }
    const to = toRef === undefined ? 'draft' : toRef
    if ((from === 'draft' || to === 'draft') && !mayReadDraft(grants, slug)) {
      return c.json({ error: `reading the draft requires a flow scope on flow:${slug}` }, 403)
    }
    const log = await readLog(pool)
    const diff = definitionDiff(log, slug, from, to)
    if (diff === undefined) {
      return c.json({ error: `the flow ${slug} has no such version` }, 404)
    }
    return c.json({
      slug,
      from: String(diff.from),
      to: String(diff.to),
      changes: diff.changes.map((change) => withAgents(log, change)),
    })
  })

  // Issue #232, AC-1, AC-2, I8: the grants on one flow and its steps. This is
  // the administrator's view that the builder reads to show and add starters,
  // so a principal without `flow.grant` on the flow or `org.grants` on the
  // organization reads nothing. The grants are a projection of the log (I4)
  // and answer in log order.
  app.get('/api/v1/flows/:slug/grants', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const resource = `flow:${slug}`
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.grants', 'org') && !authorize(grants, 'flow.grant', resource)) {
      return c.json(
        {
          error: `reading the grants requires the scope org.grants on org or flow.grant on ${resource}`,
        },
        403
      )
    }
    const held = await grantsOfFlow(pool, slug)
    if (!held.some(({ principal }) => principal.startsWith('group:'))) return c.json(held)
    // A directory that does not answer costs the names and not the grants.
    const groups = await listDirectoryGroups(config).catch(() => [])
    const names = new Map(groups.map((group) => [`group:${group.id}`, group.name]))
    return c.json(
      held.map((grant) => {
        const name = names.get(grant.principal)
        return name === undefined ? grant : { ...grant, name }
      })
    )
  })

  app.post('/api/v1/operations', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const body = await readJsonObject(c)
    if (body === undefined || typeof body.type !== 'string') {
      return c.json({ error: 'the body needs an operation' }, 400)
    }
    return serveOperation(c, pool, config, auth, body)
  })

  // The log read is authorized (I8, #256): the engine keeps the events of the
  // instances the principal may read, the configuration changes of the flows
  // it holds instance.timeline on, and everything for org.grants. The
  // `instance` and `limit` queries serve `coforms log` (S16, DX-3).
  app.get('/api/v1/log', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const log = await readLog(pool)
    const instanceId = nonEmpty(c.req.query('instance'))
    const limitQuery = nonEmpty(c.req.query('limit'))
    const limit = limitQuery === undefined ? undefined : Number(limitQuery)
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
      return c.json({ error: 'limit must be a non-negative integer' }, 400)
    }
    // The polling fallback reads the events after a position (#260, RT-1).
    const afterQuery = nonEmpty(c.req.query('after'))
    const after = afterQuery === undefined ? undefined : Number(afterQuery)
    if (after !== undefined && (!Number.isInteger(after) || after < 0)) {
      return c.json({ error: 'after must be a non-negative integer' }, 400)
    }
    const teamMembers = await teamMembersFor(pool, log)
    const versions = log.filter((event) => event.type === DEFINITION_PUBLISHED)
    const groupMembers = await groupMembersFor(
      config,
      versions.map((event) => event.payload.definition)
    )
    const resolve = resolverFor(undefined, {}, teamMembers, groupMembers)
    // The read is authorized over the whole log (I8): an instance's events
    // are readable through the instance the log holds, so the position
    // filter applies to the answer, not to what the authorization reads.
    const flow = nonEmpty(c.req.query('flow'))
    const readable = readableLog(log, auth.principal.id, {
      grants: grantsFor(log, auth.principal),
      resolve,
      standing: await rightsNow(pool, log, Date.now(), auth.principal.id),
      ...(instanceId === undefined ? {} : { instanceId }),
      ...(flow === undefined ? {} : { flow }),
    })
    const since = after === undefined ? readable : readable.filter((event) => event.seq > after)
    return c.json(
      limit === undefined || limit >= since.length ? since : since.slice(since.length - limit)
    )
  })

  // The whole derived state is the organization's (I8): org.grants on org.
  app.get('/api/v1/state', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const log = await readLog(pool)
    const grants = grantsFor(log, auth.principal)
    if (!authorize(grants, 'org.grants', 'org')) {
      return c.json({ error: 'the state needs org.grants on org' }, 403)
    }
    // An administrator reads that everything happened, and what each event says
    // only as far as they may read its submission (VT-8, ADR 0021).
    const shown = readableEvents(log, auth.principal.id, log, grants)
    return c.json({ applied: shown.map((event) => event.operationId), log: shown })
  })

  // Issue #292, VT-7, VT-4, I8: where every submission stands, as a list over
  // the flows and as the numbers of one flow (server/board.ts).
  app.get('/api/v1/instances', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const query = readBoardQuery((name) => c.req.query(name))
    if ('error' in query) return c.json({ error: query.error }, 400)
    return c.json(await listSubmissions(pool, boardReader(config, auth), query))
  })

  app.get('/api/v1/flows/:slug/board', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const read = (await isClearedSeedRecord(pool, 'flow', slug))
      ? undefined
      : await readFlowBoard(pool, boardReader(config, auth), slug)
    if (read === undefined) return noPublishedFlow(c, slug)
    if (read.readable === 0 && !mayReadBoard(read.grants, slug)) return noBoard(c, slug)
    return c.json(read.board)
  })

  // VT-9, VT-4, I8: how a flow performs over time, and the rows behind it
  // (server/performance.ts). The authorization is the board's.
  app.get('/api/v1/flows/:slug/performance', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const query = readPeriodQuery((name) => c.req.query(name))
    if ('error' in query) return c.json({ error: query.error }, 400)
    const read = (await isClearedSeedRecord(pool, 'flow', slug))
      ? undefined
      : await readFlowPerformance(pool, boardReader(config, auth), slug, query)
    if (read === undefined) return noPublishedFlow(c, slug)
    if (read.readable === 0 && !mayReadBoard(read.grants, slug)) return noBoard(c, slug)
    return c.json(read.performance)
  })

  app.get('/api/v1/flows/:slug/export.csv', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const slug = c.req.param('slug')
    const period = readPeriodQuery((name) => c.req.query(name))
    if ('error' in period) return c.json({ error: period.error }, 400)
    const filters = readBoardQuery((name) => c.req.query(name))
    if ('error' in filters) return c.json({ error: filters.error }, 400)
    if (
      (await isClearedSeedRecord(pool, 'flow', slug)) ||
      (await readNewestVersion(pool, slug)) === undefined
    ) {
      return noPublishedFlow(c, slug)
    }
    const read = await exportSubmissions(pool, boardReader(config, auth), {
      ...filters,
      ...period,
      flow: slug,
    })
    if (read.readable === 0 && !mayReadBoard(read.grants, slug)) return noBoard(c, slug)
    return csvFile(c, slug, read.lines)
  })

  app.get('/api/v1/instances/export.csv', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const query = readBoardQuery((name) => c.req.query(name))
    if ('error' in query) return c.json({ error: query.error }, 400)
    const read = await exportSubmissions(pool, boardReader(config, auth), query)
    return csvFile(c, query.flow ?? 'submissions', read.lines)
  })

  app.get('/api/v1/instances/:instanceId', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const instanceId = c.req.param('instanceId')
    // The log still holds a cleared demo instance (I4). The seed record is the
    // operational mark that its projection was removed, so the read answers
    // 404 exactly as a missing projection row would (DE-4).
    if (await isClearedSeedRecord(pool, 'instance', instanceId)) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    let log = await readLogOf(pool, instanceId)
    let instance = instanceOf(log, instanceId)
    if (instance === undefined) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    // An open draft moves to the newest published version when its starter
    // opens it again (RT-6, S04): the rebind is an attributed operation that
    // keeps every value and names what no longer fits, appended before the
    // read answers, so the form the author sees is the version they submit.
    // For an agent that only reads, the draft stays where its person left it (AG-1).
    const opens = auth.principal.agent?.may.includes('fill') ?? true
    if (opens && instance.submitted === false && instance.starter === auth.principal.id) {
      const newest = publishedFlow(log, instance.flow)
      if (newest !== undefined && newest.contentHash !== instance.definitionVersion) {
        const rebound = rebindDraft(instance, auth.principal.id, newest, operationDeps)
        if (rebound.accepted && rebound.operation !== undefined) {
          await appendOperation(pool, through(auth.principal, rebound.operation))
          log = await readLog(pool)
          instance = instanceOf(log, instanceId) ?? instance
        }
      }
    }
    const published = publishedByHash(log, instance.definitionVersion)
    if (published === undefined) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    // The session identifies the actor. The optional `actor` query parameter is
    // the harness compatibility seam and is ignored here (#222).
    const resolver = await resolverForRequest(config, pool, log, published.definition, instance)
    const now = Date.now()
    const standing = await rightsNow(pool, log, now, auth.principal.id)
    const readAs = (definition: FlowDefinition, shown: ProjectedInstance) =>
      readInstance(
        auth.principal.id,
        withStanding(shown, shown.flow, definition, standing),
        { flow: shown.flow, definition, log, grants: grantsFor(log, auth.principal) },
        resolver
      )
    let view = readAs(published.definition, instance)
    // Only a principal that may read the instance causes the reads of its
    // current form (FM-6). The record names no instance, so a page that
    // refreshes on the instance's events does not read again and again.
    if (view !== undefined) {
      const step = published.definition.steps.find((entry) => entry.key === instance.currentStep)
      const sources = await readSources(pool, config, step, {
        user: auth.principal.id,
      })
      if (Object.keys(sources).length > 0) {
        view = readAs(withSources(published.definition, sources), instance)
      }
    }
    if (view === undefined) {
      return c.json({ error: 'the principal may not read the instance' }, 403)
    }
    // The undo window is the close time plus the flow's period; an absent
    // setting uses the server default (WF-5, S13). The engine read carries the
    // close marker and the closer, and the server adds the window so the page
    // knows when the Undo control stops being offered.
    const undoHours = published.definition.undoHours ?? DEFAULT_UNDO_HOURS
    const requests = await readRequests(pool)
    const history = readableEvents(
      eventsOfInstance(log, instanceId),
      auth.principal.id,
      log,
      grantsFor(log, auth.principal),
      standsOn(log, standing)
    )
    return c.json({
      ...view,
      number: requests.get(instanceId)?.number ?? instanceId,
      subject: requests.subjectFor(readerOf(auth.principal, log, standing), instanceId),
      ...(view.closedAt === undefined ? {} : { undoUntil: view.closedAt + undoHours * HOUR_MS }),
      ...(await namesOf(pool, view, instance, history, awayAt(log, now), config.timeZone)),
    })
  })

  // Issue OU-1, FM-3, VT-2, VT-5, I4, I8, I12, I13, ADR 0009: the instance
  // PDF. It is another read of the instance through the same engine rule as
  // the instance read, so a principal without `mayRead` answers 403 and a
  // cleared or unknown instance answers 404. The form is the current step by
  // default or the `step` query, with the step's rules and the values the
  // actor may read; the history is the instance's tracker and timeline (I4).
  app.get('/api/v1/instances/:instanceId/pdf', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const instanceId = c.req.param('instanceId')
    if (await isClearedSeedRecord(pool, 'instance', instanceId)) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    const log = await readLogOf(pool, instanceId)
    const recorded = instanceOf(log, instanceId)
    if (recorded === undefined) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    const published = publishedByHash(log, recorded.definitionVersion)
    if (published === undefined) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    const requested = nonEmpty(c.req.query('step'))
    if (
      requested !== undefined &&
      !published.definition.steps.some((step) => step.key === requested)
    ) {
      return c.json({ error: `no step has the key ${requested}` }, 404)
    }
    const context = {
      flow: recorded.flow,
      definition: published.definition,
      log,
      grants: grantsFor(log, auth.principal),
    }
    const resolver = await resolverForRequest(config, pool, log, published.definition, recorded)
    const standing = await rightsNow(pool, log, Date.now(), auth.principal.id)
    const instance = withStanding(recorded, recorded.flow, published.definition, standing)
    const view =
      requested === undefined
        ? readInstance(auth.principal.id, instance, context, resolver)
        : readInstanceStep(auth.principal.id, instance, context, requested, resolver)
    if (view === undefined) {
      return c.json({ error: 'the principal may not read the instance' }, 403)
    }
    if (
      requested !== undefined &&
      !mayReadStep(auth.principal.id, instance, context, requested, resolver)
    ) {
      return c.json(
        {
          error: `the form of the step ${requested} is for the people who had that step, or for a holder of instance.read on flow:${instance.flow}`,
        },
        403
      )
    }
    // A draft holds what a submit would refuse, and to lay out a megabyte holds the server.
    const values = instance.submitted === false ? view.values : {}
    const long = published.definition.steps
      .flatMap(fieldsOf)
      .find((field) => isOverLimit(field, values[field.key]))
    if (long !== undefined) {
      return c.json({ error: `${long.key} is too long for a submission, so for a PDF too` }, 409)
    }
    const requests = await readRequests(pool)
    const number = requests.get(instanceId)?.number ?? 'Request'
    const pdf = renderInstancePdf({
      form: requests.titleOf(instance.flow),
      number,
      subject: requests.subjectFor(readerOf(auth.principal, log, standing), instanceId),
      organization: config.organization,
      timeZone: config.timeZone,
      printedBy: auth.principal.displayName,
      now: operationDeps.clock(),
      definition: published.definition,
      ...(requested === undefined ? {} : { step: requested }),
      ...(instance.starter === undefined ? {} : { starter: instance.starter }),
      assignees: refreshLive(instance, resolver, published.definition).assignees.flatMap((entry) =>
        entry.step === instance.currentStep ? entry.members : []
      ),
      view,
      names: Object.fromEntries(requests.people().map((one) => [one.id, one.displayName])),
      // A file travels, so it never holds what only the people who decide may read (VT-8, I8).
      timeline: timeline(
        readableEvents(
          log.filter(
            (event) =>
              event.payload.instanceId === instanceId &&
              !isRestricted(event) &&
              !isPreparation(event.type)
          ),
          auth.principal.id,
          log,
          context.grants,
          (one) =>
            withStanding(
              refreshLive(one, resolver, published.definition),
              one.flow,
              published.definition,
              standing
            )
        )
      ).map((entry) => withAgents(log, entry)),
      comments: readableOf(
        auth.principal.id,
        commentsOf(log, instanceId),
        refreshLive(instance, resolver, published.definition),
        context
      )
        .filter(({ audience }) => audience === 'everyone')
        .map((comment) => withAgents(log, comment)),
      fonts: readFont,
    })
    const file = requested === undefined ? number : `${number}-${requested}`
    return c.body(new Uint8Array(pdf), 200, {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${file.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf"`,
    })
  })

  // Issue #246, S15, VT-5, VT-6, I4, I8, I12: the instance timeline and the
  // global change feed. Both are projections of the one log (I4), never a
  // second store. The server filters and authorizes; the engine maps the
  // entries. The instance timeline authorizes the instance's own events with
  // the same rule as the instance read, and adds the flow's configuration
  // changes only to an actor that holds `instance.timeline` on the flow. The
  // global feed requires that scope on the named flow or `org.grants` on the
  // organization, so a requester without it reads nothing (I8).
  app.get('/api/v1/instances/:instanceId/timeline', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const instanceId = c.req.param('instanceId')
    // A cleared demo instance is absent from the live surface (DE-4), exactly
    // as the instance read answers 404 for it.
    if (await isClearedSeedRecord(pool, 'instance', instanceId)) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    const log = await readLog(pool)
    const recorded = instanceOf(log, instanceId)
    if (recorded === undefined) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    const published = publishedByHash(log, recorded.definitionVersion)
    if (published === undefined) {
      return c.json({ error: 'the log holds no such instance' }, 404)
    }
    const grants = grantsFor(log, auth.principal)
    const standing = await rightsNow(pool, log, Date.now(), auth.principal.id)
    const instance = withStanding(recorded, recorded.flow, published.definition, standing)
    if (
      !mayRead(auth.principal.id, instance, {
        flow: instance.flow,
        definition: published.definition,
        log,
        grants,
      })
    ) {
      return c.json({ error: 'the principal may not read the instance' }, 403)
    }
    const includeChanges = includesChanges(c.req.query('includeChanges'))
    if (includeChanges && !authorize(grants, 'instance.timeline', `flow:${instance.flow}`)) {
      return c.json(
        {
          error: `reading the flow's configuration changes requires the scope instance.timeline on flow:${instance.flow}`,
        },
        403
      )
    }
    const events = log.filter(
      (event) =>
        event.payload.instanceId === instanceId ||
        (includeChanges &&
          isConfigChange(event.type) &&
          (flowOf(event) === instance.flow || event.type === TEAM_CHANGE_TYPE))
    )
    const { labelsOf } = await readRequests(pool)
    return c.json(
      timeline(readableEvents(events, auth.principal.id, log, grants, standsOn(log, standing))).map(
        (entry) => ({
          ...withAgents(log, entry),
          ...labelsOf(instanceId, entry.step, entry.outcome, partsIn(entry)),
        })
      )
    )
  })

  // Issue #269, SE-1, I8, I14: the messages of an instance with their
  // delivery status, and a flow owner's resend. The read is authorized like
  // the instance read; the resend needs task.reassign on the flow or
  // org.grants, queues the row again and records one attributed event.
  const openInstance = async (
    c: Context,
    instanceId: string
  ): Promise<
    | ({ readonly kind: 'ok' } & OpenInstance)
    | { readonly kind: 'answer'; readonly response: Response }
  > => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return { kind: 'answer', response: unauthorized(c) }
    if (await isClearedSeedRecord(pool, 'instance', instanceId)) {
      return { kind: 'answer', response: c.json({ error: 'the log holds no such instance' }, 404) }
    }
    const log = await readLog(pool)
    const recorded = instanceOf(log, instanceId)
    const published =
      recorded === undefined ? undefined : publishedByHash(log, recorded.definitionVersion)
    if (recorded === undefined || published === undefined) {
      return { kind: 'answer', response: c.json({ error: 'the log holds no such instance' }, 404) }
    }
    const { definition } = published
    const live = refreshLive(
      recorded,
      await resolverForRequest(config, pool, log, definition, recorded),
      definition
    )
    // Every stand-in, and not the caller alone: a comment can name each of them (AS-8, VT-8).
    const standing = await rightsNow(pool, log, Date.now())
    const instance = withStanding(live, live.flow, definition, standing)
    const grants = grantsFor(log, auth.principal)
    if (!mayRead(auth.principal.id, instance, { flow: instance.flow, definition, log, grants })) {
      return {
        kind: 'answer',
        response: c.json({ error: 'the principal may not read the instance' }, 403),
      }
    }
    return { kind: 'ok', log, instance, definition, grants, principal: auth.principal.id }
  }

  // VT-8, I8, A4, ADR 0019: the conversation on a submission, the people a
  // comment may name, and the mark of how far the reader has read. The page
  // moves the mark only when something is new, so a view writes nothing.
  app.get('/api/v1/instances/:instanceId/comments', async (c) => {
    const checked = await openInstance(c, c.req.param('instanceId'))
    if (checked.kind === 'answer') return checked.response
    return c.json(await readConversation(pool, checked))
  })

  app.get('/api/v1/instances/:instanceId/readers', async (c) => {
    const checked = await openInstance(c, c.req.param('instanceId'))
    if (checked.kind === 'answer') return checked.response
    return c.json(await readReaders(pool, checked))
  })

  app.put('/api/v1/instances/:instanceId/comments/seen', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const seq = (await readJsonObject(c))?.seq
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) {
      return c.json({ error: 'seq is the position of the last comment you saw' }, 400)
    }
    const checked = await openInstance(c, c.req.param('instanceId'))
    if (checked.kind === 'answer') return checked.response
    // A mark past the log would hide the comments that come next.
    const last = Math.min(seq, checked.log.at(-1)?.seq ?? 0)
    await markSeen(pool, checked.principal, checked.instance.instanceId, last)
    return c.json({ seq: last })
  })

  app.get('/api/v1/instances/:instanceId/mail', async (c) => {
    const instanceId = c.req.param('instanceId')
    const checked = await openInstance(c, instanceId)
    if (checked.kind === 'answer') return checked.response
    const { principal, instance, log, definition, grants } = checked
    const inside = decides(principal, instance, { flow: instance.flow, definition, log, grants })
    return c.json(await readInstanceMail(pool, instanceId, inside))
  })

  app.post('/api/v1/instances/:instanceId/mail/:mailId/resend', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const instanceId = c.req.param('instanceId')
    const mailId = c.req.param('mailId')
    const checked = await openInstance(c, instanceId)
    if (checked.kind === 'answer') return checked.response
    const owner =
      authorize(checked.grants, 'task.reassign', `flow:${checked.instance.flow}`) ||
      authorize(checked.grants, 'org.grants', 'org')
    if (!owner) {
      return c.json(
        {
          error: `sending a message again requires the scope task.reassign on flow:${checked.instance.flow}`,
        },
        403
      )
    }
    const { principal, instance, log, definition, grants } = checked
    const inside = decides(principal, instance, { flow: instance.flow, definition, log, grants })
    const restricted = await isRestrictedMail(pool, mailId)
    const row = restricted && !inside ? undefined : await requeueMail(pool, instanceId, mailId)
    if (row === undefined) {
      return c.json({ error: 'the instance has no such message that went out' }, 404)
    }
    await appendOperation(
      pool,
      createOperation(
        'mail.resent@1',
        {
          instanceId,
          mailId,
          effect: row.effect,
          ...(restricted ? { audience: 'deciders' } : {}),
        },
        operationDeps,
        checked.principal
      )
    )
    return c.json(row)
  })

  // SE-6, I8, I13, ADR 0023: what the submission sent to other systems, with
  // the state of each call, and one more try for a flow owner or a holder of
  // `org.connectors`.
  app.get('/api/v1/instances/:instanceId/calls', async (c) => {
    const checked = await openInstance(c, c.req.param('instanceId'))
    if (checked.kind === 'answer') return checked.response
    return c.json(await instanceCalls(pool, checked.instance.instanceId))
  })

  app.post('/api/v1/instances/:instanceId/calls/:callId/retry', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const checked = await openInstance(c, c.req.param('instanceId'))
    if (checked.kind === 'answer') return checked.response
    const { grants, instance, principal } = checked
    const allowed =
      authorize(grants, 'task.reassign', `flow:${instance.flow}`) ||
      authorize(grants, 'org.connectors', 'org') ||
      authorize(grants, 'org.grants', 'org')
    if (!allowed) {
      return c.json(
        { error: `sending again requires the scope task.reassign on flow:${instance.flow}` },
        403
      )
    }
    const call = await requeueCall(pool, instance.instanceId, c.req.param('callId'))
    if (call === undefined) return c.json({ error: 'the instance has no such failed call' }, 404)
    await appendOperation(
      pool,
      createOperation(
        'connector.retried@1',
        {
          instanceId: instance.instanceId,
          callId: call.id,
          operation: `connector:${call.operation}`,
        },
        operationDeps,
        principal
      )
    )
    return c.json(call)
  })

  // SE-6, SE-7, FM-6, I8, ADR 0023: the connectors. `org.connectors` on `org`
  // reads them whole; `flow.build` on any flow reads the names to choose from.
  app.get('/api/v1/connectors', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    const full = authorize(grants, 'org.connectors', 'org')
    if (!full && !grants.some((grant) => grant.scopes.includes('flow.build'))) {
      return c.json(
        { error: 'reading the connectors requires org.connectors on org, or flow.build' },
        403
      )
    }
    return c.json(await connectionsOf(pool, config.connectorSecrets, full))
  })

  // One read, made now, for the person who configures it (SE-6, D4, I7). A
  // write is refused: a try never changes the other system.
  app.post('/api/v1/connectors/:connector/operations/:operation/try', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    if (!csrfOk(c, auth)) return csrfRefused(c)
    const grants = await grantsOfCaller(pool, auth.principal)
    if (!authorize(grants, 'org.connectors', 'org')) {
      return c.json({ error: 'trying a connector requires the scope org.connectors on org' }, 403)
    }
    const name = `connector:${c.req.param('connector')}.${c.req.param('operation')}`
    const connectors = await readConnectors(pool)
    if (!isRead(connectors, name)) {
      return c.json({ error: 'only a configured operation that reads can be tried' }, 400)
    }
    const params = (await readJsonObject(c))?.params
    const given = isRecord(params) ? params : {}
    let data: JsonValue | undefined
    const outcome = await runRead(
      pool,
      config,
      connectors,
      {
        operation: name,
        params: { user: auth.principal.id, ...(given as Record<string, JsonValue>) },
      },
      (answer) => {
        data = answer
      }
    )
    return c.json({ outcome, ...(data === undefined ? {} : { answer: data }) })
  })

  // Issue #246, VT-6, S15, I4, I8: the global change feed. It answers the log
  // in the one global order, filtered by flow and by event type. An actor
  // without `instance.timeline` on the flow and without `org.grants` on the
  // organization reads nothing, so a normal requester answers 403.
  app.get('/api/v1/timeline', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const flow = nonEmpty(c.req.query('flow'))
    const type = nonEmpty(c.req.query('type'))
    const grants = await grantsOfCaller(pool, auth.principal)
    const allowed = authorize(grants, 'org.grants', 'org')
    if (!allowed && flow === undefined) {
      return c.json(
        { error: 'the change feed requires instance.timeline on a flow or org.grants on org' },
        403
      )
    }
    if (!allowed && flow !== undefined && !authorize(grants, 'instance.timeline', `flow:${flow}`)) {
      return c.json(
        {
          error: `the change feed requires instance.timeline on flow:${flow} or org.grants on org`,
        },
        403
      )
    }
    const page = readFeedPage((name) => nonEmpty(c.req.query(name)))
    if ('error' in page) return c.json(page, 400)
    // What only the people who decide may read stays out for everybody else (VT-8, I8).
    const log = await readLog(pool)
    const own = standsOn(log, await rightsNow(pool, log, Date.now(), auth.principal.id))
    const entries = timelineFor(readableEvents(log, auth.principal.id, log, grants, own), {
      ...(flow === undefined ? {} : { flow }),
      ...(type === undefined ? {} : { type }),
      reader: auth.principal.id,
      ...page,
    })
    // A flow owner reads no directory, so the feed names its people itself (ID-4).
    const principals = (entry: Pick<TimelineEntry, 'actor' | 'person' | 'standsFor'>) =>
      [entry.actor, entry.person, entry.standsFor].filter((id): id is string => id !== undefined)
    const names = await readDisplayNames(pool, [...new Set(entries.flatMap(principals))])
    const numbers = await readNumbers(
      pool,
      entries.flatMap((entry) => (entry.instance === undefined ? [] : [entry.instance]))
    )
    const { labelsOf } = await readRequests(pool)
    const numbered = entries.map((raw) => {
      const entry = withAgents(log, raw)
      if (entry.instance === undefined) return entry
      const number = numbers.get(entry.instance)
      return {
        ...entry,
        ...(number === undefined ? {} : { number }),
        ...labelsOf(entry.instance, entry.step, entry.outcome, partsIn(entry)),
      }
    })
    return c.json(
      numbered.map((entry) => {
        const known = principals(entry).flatMap((id) => {
          const name = names.get(id)
          return name === undefined ? [] : [[id, name]]
        })
        return known.length === 0 ? entry : { ...entry, names: Object.fromEntries(known) }
      })
    )
  })

  // Issue #226, VT-1, VT-2, S14, AS-2, AC-5, I8: the inbox. The three tabs
  // read the instance and task projections, and the engine authorizes every
  // row before it leaves the server, so the inbox never shows another
  // principal's task. The state comes from the task projection; the instance
  // status answers for a current step that has no task row yet.
  app.get('/api/v1/inbox', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const tab = readInboxTab(c.req.query('tab'))
    if (tab === undefined) {
      return c.json({ error: 'the inbox tab is my, available or started' }, 400)
    }
    const log = await readLog(pool)
    const now = Date.now()
    const standing = await rightsNow(pool, log, now, auth.principal.id)
    const reader = readerOf(auth.principal, log, standing)
    const { grants } = reader
    const items: InboxItem[] = []
    const read = new Map<string, CountedInstance>()
    const cleared = await clearedSeedIds(pool, 'instance')
    const requests = await readRequests(pool)
    const rows: readonly (InboxRow & { readonly standsFor?: string })[] = [
      ...(await readInboxRows(pool, tab, auth.principal.id)),
      ...(await standInRows(pool, log, tab, auth.principal.id, now)),
    ]
    for (const row of rows) {
      if (cleared.has(row.instanceId) || read.has(row.instanceId)) continue
      const recorded = instanceOf(log, row.instanceId)
      if (recorded === undefined) continue
      if (reader.agent && !coversFlow(reader.agent, recorded.flow)) continue
      const published = publishedByHash(log, recorded.definitionVersion)
      if (published === undefined) continue
      const instance = withStanding(recorded, recorded.flow, published.definition, standing)
      if (
        !mayRead(auth.principal.id, instance, {
          flow: instance.flow,
          definition: published.definition,
          log,
          grants,
        })
      ) {
        continue
      }
      read.set(row.instanceId, {
        instance,
        flow: instance.flow,
        definition: published.definition,
      })
      // The parts that wait for the reader, their own and in the place of others (WF-6, AS-8).
      const parts = seatsWaiting(instance, auth.principal.id).map(({ part }) => part)
      items.push({
        instanceId: row.instanceId,
        number: requests.get(row.instanceId)?.number ?? row.instanceId,
        subject: requests.subjectFor(reader, row.instanceId),
        flowSlug: row.flowSlug,
        step: row.step,
        state: inboxState(row.taskState, row.instanceStatus),
        ...(row.holder === null ? {} : { holder: row.holder }),
        ...(row.standsFor === undefined
          ? {}
          : {
              standsFor: {
                id: row.standsFor,
                displayName: requests.nameOf(row.standsFor) ?? row.standsFor,
              },
            }),
        ...(row.dueAt === null ? {} : { dueAt: row.dueAt }),
        ...(row.required === null ? {} : { required: row.required }),
        ...(row.approvals === null ? {} : { approvals: row.approvals }),
        ...(parts.length === 0 ? {} : { parts }),
        lastActivityAt: row.lastActivityAt,
      })
    }
    const talked = await commentCounts(pool, auth.principal.id, grants, read)
    return c.json(items.map((item) => ({ ...item, ...talked.get(item.instanceId) })))
  })

  // Issue #252, S08, I10, AS-5, I8: the Unroutable queue. A task whose targets
  // resolve to nobody is in the queue, and the flow owner sees it here. The
  // server authorizes every row against `task.reassign` on the flow (or
  // `org.grants` on the organization), so no other principal reads it.
  app.get('/api/v1/unroutable', async (c) => {
    const auth = await authenticate(c, pool, config)
    if (auth === undefined) return unauthorized(c)
    const log = await readLog(pool)
    const grants = grantsFor(log, auth.principal)
    const allowed = authorize(grants, 'org.grants', 'org')
    const items = []
    const rows = await readUnroutableRows(pool)
    const numbers = await readNumbers(
      pool,
      rows.map((row) => row.instanceId)
    )
    for (const row of rows) {
      if (!allowed && !authorize(grants, 'task.reassign', `flow:${row.flowSlug}`)) continue
      items.push({
        instanceId: row.instanceId,
        number: numbers.get(row.instanceId) ?? row.instanceId,
        flowSlug: row.flowSlug,
        step: row.step,
        state: 'unroutable',
        lastActivityAt: row.lastActivityAt,
      })
    }
    return c.json(items)
  })

  const door: Door = {
    config,
    pool,
    enter: async (c, use) => {
      const auth = await authenticate(c, pool, config)
      if (auth === undefined) return { refusal: unauthorized(c) }
      if (use === 'change' && !csrfOk(c, auth)) return { refusal: csrfRefused(c) }
      return { caller: { principal: auth.principal } }
    },
    mayReadFlow,
    tell: hub.tell,
    apply: (c, principal, intent, before) =>
      serveOperation(c, pool, config, { principal }, intent, before),
    csv: csvFile,
    resolver: (log, definition, instance) =>
      resolverForRequest(config, pool, log, definition, instance),
    reader: (principal) => boardReader(config, { principal }),
    body: readJsonObject,
  }
  mountSearch(app, door)
  mountNotifications(app, door)
  mountViews(app, door)
  mountBulk(app, door)
  mountAdmin(app, door)
  mountFiles(app, door)
  mountInbox(app, door)
  mountAbsences(app, door)
  mountReports(app, door)
  mountDelivery(app, door)
  mountAccess(app, door)
  mountAgents(app, door)
  mountCheck(app, door)

  app.all('*', (c) => c.json({ error: 'not found in this slice' }, 404))

  return app
}

/** The most entries that one page of the change feed holds (VT-6). */
const MAX_FEED = 500

/** Read the kind, the order and the page of the change feed, or the reason it is refused (VT-6). */
function readFeedPage(
  read: (name: string) => string | undefined
): Pick<TimelineFilter, 'kind' | 'order' | 'before' | 'limit'> | { readonly error: string } {
  const kind = read('kind')
  if (kind !== undefined && !TIMELINE_KINDS.includes(kind as TimelineKind)) {
    return { error: `kind is one of ${TIMELINE_KINDS.join(', ')}` }
  }
  const order = read('order') ?? 'asc'
  if (order !== 'asc' && order !== 'desc') return { error: 'order is asc or desc' }
  const whole = (name: string): number | undefined => {
    const text = read(name)
    return text === undefined ? undefined : Number(text)
  }
  const before = whole('before')
  if (before !== undefined && !(Number.isSafeInteger(before) && before >= 1)) {
    return { error: 'before is the seq of an entry' }
  }
  const limit = whole('limit')
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_FEED)) {
    return { error: `limit is a whole number from 1 to ${MAX_FEED}` }
  }
  return {
    order,
    ...(kind === undefined ? {} : { kind: kind as TimelineKind }),
    ...(before === undefined ? {} : { before }),
    ...(limit === undefined ? {} : { limit }),
  }
}

/**
 * Append one resolved operation or answer the engine's refusal (#222). A start
 * or a completion is resolved before it is appended; a claim carries the
 * version it read and the engine checks it (I5). A withdraw, a cancel and an
 * undo are close intents that the engine resolves (S13, WF-4, WF-5).
 */
async function serveOperation(
  c: Context,
  pool: Pool,
  config: Config,
  auth: Pick<Auth, 'principal'>,
  body: Record<string, unknown>,
  before?: Record<string, unknown>
) {
  // A retry of an applied intent is the same change (I1, #256): the server
  // answers the event the log holds and resolves nothing again, so a client
  // whose first answer was lost never reads a refusal for a change that
  // landed.
  if (typeof body.id !== 'string' || body.id === '' || body.id.length > 200) {
    return c.json({ error: 'an operation needs an id of 1 to 200 characters (I1)' }, 400)
  }
  if (typeof body.at !== 'number' || body.at < 0) {
    return c.json({ error: 'an operation needs a time, in milliseconds (I6)' }, 400)
  }
  // A device without a connection stamps what it queues, so the time may be
  // past. It is never ahead: an undo period and a deadline count from it.
  const intent = await withRequestId(pool, auth.principal, {
    ...body,
    at: Math.min(Math.floor(body.at), Date.now()),
  })
  const applied = await readEventByOperation(pool, body.id)
  if (applied !== undefined) return retried(c, applied, auth)
  let log = await readLog(pool)
  // What a key does not allow causes no read of a connector or the directory either (AG-3, I8).
  const { agent } = auth.principal
  const kept = agent && refusedToAgent({ log, principal: auth.principal }, intent, agent)
  if (kept !== undefined && 'error' in kept) return refusedIntent(c, kept)
  // The directory is read once per request (AS-4, #252), and only for an
  // intent that routes a step or claims one (#267): the team projection and
  // the Keycloak groups, so every resolution in this request reads one
  // snapshot. A grant never touches the directory. The resolver itself is
  // pure (server/intents.ts).
  const routes = ROUTING_INTENTS.has(String(body.type))
  const claims = body.type === STEP_CLAIMED
  const teamMembers = routes ? await teamMembersFor(pool, log) : new Map()
  // A claim refreshes only the groups the task names (AS-4, #267), and a routing
  // intent may reach any group of its form; neither reads the whole realm.
  const groupMembers = claims
    ? await directoryGroupMembers(config, claimedGroups(log, intent))
    : routes
      ? await groupMembersFor(config, formsOf(log, intent))
      : new Map()
  // The deprovisioned accounts come from the log and the manager of the
  // starter from the directory (ID-5, AS-1, #267); a claim resolves no
  // dynamic target, so it reads no manager.
  const directory = routes
    ? await directoryFor(config, log, routingStarters(log, intent, auth.principal.id))
    : {}
  // The reads that the intent's form names run before the engine judges it,
  // so a value is checked against what the connector answers now (FM-6).
  const read = formOf(log, intent)
  const sources = await readSources(pool, config, read?.step, {
    user: auth.principal.id,
    instanceId: read?.instanceId,
  })
  const naming = COMMENT_TYPES.has(String(body.type)) || body.type === ABSENCE_CHANGE_TYPE
  const person = naming ? await personSource(pool, log) : undefined
  const payload = isRecord(intent.payload) ? intent.payload : {}
  const knowsFlow =
    body.type === ABSENCE_CHANGE_TYPE && payload.flows !== undefined
      ? await formsKnownTo(
          pool,
          readerOf(auth.principal, log, await rightsNow(pool, log, Date.now(), auth.principal.id))
        )
      : undefined
  const undoes = body.type === EVENT_UNDONE ? Number(payload.eventId) : Number.NaN
  const sentMail = Number.isSafeInteger(undoes) ? await readSentMail(pool, undoes) : []
  const acted = typeof payload.instanceId === 'string' ? [payload.instanceId] : []
  // What a client puts into a file field is checked against what the store holds (FM-4, ADR 0031).
  const files =
    isRecord(payload.values) && fileIds(payload.values).length > 0
      ? await readStoredFiles(pool, acted[0])
      : undefined
  // The append lands only on the state the engine decided on (I5, ADR 0017).
  // When another action on the instance landed first, the engine decides
  // again: two decisions on a group step both land, and a second claim is
  // refused as stale. Each round appends one of the competing operations.
  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
    if (attempt > 0) log = await readLog(pool)
    // A key that ended while the request ran writes nothing (AG-5).
    if (agent !== undefined && activeAgent(log, agent.id, Date.now()) === undefined) {
      return unauthorized(c)
    }
    // The same intent may have landed from another request since the look above (I1).
    const landed = log.findLast((event) => event.operationId === body.id)
    if (landed !== undefined) return retried(c, landed, auth)
    // An intent that goes `before` this one, as the claim before an approval,
    // is decided first and this one on what it leaves. Both land or neither (I2).
    const operations: Operation[] = []
    let decided = log
    // The people whose rights a stand-in has, with their groups (AS-8, AC-1).
    const away = awayAt(log, Date.now()).map((absence) => absence.person)
    const groups = away.length === 0 ? new Map() : await groupsOfPeople(pool, away)
    for (const one of before === undefined ? [intent] : [before, intent]) {
      const resolved = resolveClientOperation(
        {
          demo: isDemo(config),
          sources,
          sentMail,
          ...(files === undefined ? {} : { files }),
          log: decided,
          principal: auth.principal,
          grants: grantsFor(decided, auth.principal),
          grantsOf: (id) => grantsFor(log, { id, groups: groups.get(id) ?? [] }),
          timeZone: config.timeZone,
          absenceDays: config.absence.longestDays,
          resolver: (starter, data) =>
            resolverFor(starter, data, teamMembers, groupMembers, directory),
          now: () => Date.now(),
          ...(person === undefined ? {} : { person }),
          ...(knowsFlow === undefined ? {} : { knowsFlow }),
        },
        one
      )
      if ('error' in resolved) return refusedIntent(c, resolved)
      operations.push(resolved.operation)
      if (one !== intent) decided = withOperation(decided, resolved.operation)
    }
    try {
      // The client gave the time, so the log also keeps when it arrived (I14).
      const receivedAt = Date.now()
      await appendOperations(
        pool,
        operations.map((operation) => ({ ...operation, receivedAt })),
        // An absence that ended, or a second one, takes away what this one decided on (AS-8).
        { ...basisOf(log, acted), ...(away.length > 0 || naming ? { absences: headOf(log) } : {}) }
      )
    } catch (error) {
      if (error instanceof StaleBasis) continue
      throw error
    }
    const event = await readEventByOperation(pool, body.id)
    if (event === undefined) throw new Error('the appended event is missing from the log (I4)')
    return c.json(answerOf(event), 201)
  }
  return c.json({ error: 'the instance keeps changing, refresh and retry' }, 409)
}

/** The answer to an intent that was refused, with what a client can react to. */
function refusedIntent(c: Context, { status, ...why }: Extract<IntentResult, { error: string }>) {
  return c.json(why, status)
}

/** The log as it would be with one more operation, for the decision that follows it. */
function withOperation(log: Log, operation: Operation): Log {
  const { id, ...rest } = operation
  const seq = (log.at(-1)?.seq ?? 0) + 1
  return [...log, { seq, operationId: id, ...rest }]
}

/** The intent with the id of the request that it names by number (ADR 0026). A start names a new id. */
async function withRequestId(
  pool: Pool,
  principal: Principal,
  intent: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const { payload } = intent
  if (intent.type === INSTANCE_STARTED || !isRecord(payload)) return intent
  if (typeof payload.instanceId !== 'string') return intent
  const instanceId = await requestId(pool, principal, payload.instanceId)
  return instanceId === payload.instanceId
    ? intent
    : { ...intent, payload: { ...payload, instanceId } }
}

/** The step whose form an intent captures, and the instance it acts on. */
function formOf(
  log: Log,
  body: Record<string, unknown>
): { readonly step?: FlowStep; readonly instanceId?: string } | undefined {
  const { type } = body
  if (type !== INSTANCE_STARTED && type !== INSTANCE_SUBMITTED && type !== STEP_COMPLETED) {
    return undefined
  }
  const payload = (body.payload ?? {}) as Readonly<Record<string, unknown>>
  if (type === INSTANCE_STARTED) {
    const flow = publishedFlow(log, String(payload.flow))
    return { step: flow?.definition.steps[0], instanceId: String(payload.instanceId) }
  }
  const instanceId = String(payload.instanceId)
  const instance = instanceOf(log, instanceId)
  if (instance === undefined) return undefined
  const steps = publishedByHash(log, instance.definitionVersion)?.definition.steps
  const step =
    type === INSTANCE_SUBMITTED
      ? steps?.[0]
      : steps?.find((candidate) => candidate.key === instance.currentStep)
  return { step, instanceId }
}

/**
 * The event as its author gets it back. Its side effects may name values of
 * fields that no step shows them, such as the parameters of a call (I8, ADR 0021).
 */
function answerOf(event: Event): Event {
  const { outbox: _, ...payload } = event.payload
  return { ...event, payload }
}

/**
 * The event a retry finds. The id of another person's operation is refused: their
 * event is not for this one (I8), and what the person did is not for their agent.
 */
function retried(c: Context, event: Event, auth: Pick<Auth, 'principal'>) {
  const { id, agent } = auth.principal
  return event.actor === id && event.via === agent?.id
    ? c.json(answerOf(event), 201)
    : c.json({ error: 'the operation id is taken; make a new one (I1)' }, 409)
}

/**
 * The team membership that a target resolves through (AS-4, #222): the
 * `team_members` projection, with the engine's own team projection as the
 * fallback that a store without the rows still answers. A team that neither
 * holds resolves to nobody, so the engine routes to the Unroutable queue (I10).
 */
async function teamMembersFor(
  pool: Pool,
  log: Log
): Promise<ReadonlyMap<string, readonly string[]>> {
  const members = new Map<string, string[]>()
  for (const team of teamsOf(log)) members.set(team.name, [...team.members])
  for (const [team, principals] of await readTeamMembers(pool)) {
    const held = members.get(team) ?? []
    members.set(team, [...new Set([...held, ...principals])])
  }
  return members
}

/**
 * The group directory of one request (AS-1, I10, #252): the groups that the
 * forms at hand name, mapped from the id that a target names to the ids of the
 * members it holds now. The map is built once per request, like
 * `teamMembersFor`, so a re-resolution in the same request reads one snapshot.
 * The other groups are not read: with 100 groups that was 101 requests to the
 * directory for each action.
 */
const groupMembersFor = (
  config: Config,
  named: unknown
): Promise<ReadonlyMap<string, readonly string[]>> =>
  directoryGroupMembers(config, groupsNamedIn(named))

/** What may name a group for an intent on an instance: its version, the newest one and its tasks. */
function formsOf(log: Log, body: Record<string, unknown>): unknown {
  const instanceId = isRecord(body.payload) ? body.payload.instanceId : undefined
  const instance = typeof instanceId === 'string' ? instanceOf(log, instanceId) : undefined
  if (instance === undefined) return undefined
  return [
    publishedByHash(log, instance.definitionVersion)?.definition,
    publishedFlow(log, instance.flow)?.definition,
    instance.assignees,
  ]
}

/**
 * The target resolver of one request, with both directory reads (AS-4, #252).
 * The team projection comes from the log and the `team_members` rows, and the
 * group membership comes from Keycloak through the service account. A read
 * refreshes the live targets only, so the seam carries the deprovisioned
 * accounts (ID-5) and reads no manager.
 */
async function resolverForRequest(
  config: Config,
  pool: Pool,
  log: Log,
  definition: FlowDefinition,
  instance: ProjectedInstance
): Promise<TargetResolver> {
  const teamMembers = await teamMembersFor(pool, log)
  const groupMembers = await groupMembersFor(config, [definition, instance.assignees])
  const directory = await directoryFor(config, log, [])
  return resolverFor(instance.starter, instance.values ?? {}, teamMembers, groupMembers, directory)
}

/** The group ids the claimed task's current step names (AS-4, #267), so the claim refreshes those alone. */
function claimedGroups(log: Log, body: Record<string, unknown>): readonly string[] {
  const payload = isRecord(body.payload) ? body.payload : {}
  const instanceId = payload.instanceId
  const instance = typeof instanceId === 'string' ? instanceOf(log, instanceId) : undefined
  if (instance === undefined) return []
  return instance.assignees
    .filter((assignee) => assignee.step === instance.currentStep && 'group' in assignee.target)
    .map((assignee) => ('group' in assignee.target ? assignee.target.group : ''))
    .filter((group) => group !== '')
}

/**
 * The starters whose manager a routing intent may need (AS-1, #267): the
 * actor of a start, or the starter of the instance the intent names. A claim
 * resolves only live targets and names none.
 */
function routingStarters(
  log: Log,
  body: Record<string, unknown>,
  actor: string
): readonly (string | undefined)[] {
  if (body.type === STEP_CLAIMED || body.type === TASK_REMINDED) return []
  if (COMMENT_TYPES.has(String(body.type)) || isPreparation(String(body.type))) return []
  if (body.type === INSTANCE_STARTED) return [actor]
  const payload = isRecord(body.payload) ? body.payload : {}
  const instanceId = payload.instanceId
  return typeof instanceId === 'string' ? [instanceOf(log, instanceId)?.starter] : []
}

/**
 * The display names of the principals a read names (ID-4, VT-3), from the
 * profile cache: the status and tracker holders, the deciders of each group
 * step (AS-7), the note authors, the closer, the actor of an undoable action,
 * the people that the shown answers name (FM-1), and whoever did something that
 * the reader finds in the history, also after they left the task or the
 * organization. A principal the cache does not hold is absent.
 */
async function namesOf(
  pool: Pool,
  view: InstanceView,
  instance: ProjectedInstance,
  history: readonly Event[],
  away: readonly Absence[],
  timeZone: string
): Promise<{
  readonly names: Record<string, string>
  readonly away?: Readonly<Record<string, AwayNote>>
}> {
  const waited = instance.assignees
    .filter((assignee) => assignee.step === instance.currentStep)
    .flatMap((assignee) => assignee.members)
  const named = new Set<string | undefined>([
    view.status.holder,
    view.closedBy,
    view.undoable?.actor,
    view.standsFor,
    ...(view.prepared ?? []).flatMap((one) => [one.forPerson, one.standsFor]),
    view.ended?.by,
    view.ended?.standsFor,
    ...view.notes.map((note) => note.actor),
    ...(view.signatures ?? []).map((signature) => signature.signer),
    ...view.tracker.flatMap((step) => [
      step.holder,
      ...(step.decisions ?? []).flatMap(({ actor, standsFor }) => [actor, standsFor]),
      ...(step.pending ?? []),
    ]),
    ...view.fields.flatMap(({ key, control }) => {
      const value = control === 'user' ? view.values[key] : undefined
      return typeof value === 'string' ? [value] : []
    }),
    ...history.flatMap((event) => [event.actor, standsForOf(event)]),
  ])
  const names = new Map((await listPrincipals(pool)).map((one) => [one.id, one.displayName]))
  const notes = awayNotes(
    away,
    [view.status.holder, ...waited, ...view.tracker.flatMap((step) => step.pending ?? [])],
    (absence) => coversFlow(absence, instance.flow),
    (id) => names.get(id),
    timeZone
  )
  return {
    names: Object.fromEntries([...names].filter(([id]) => named.has(id))),
    // Whom the open step waits for and who is away, with who stands in (AS-8).
    ...(Object.keys(notes).length === 0 ? {} : { away: notes }),
  }
}

/** The instance of an event with what a stand-in has on it (AS-8), for a read of many events. */
function standsOn(
  log: Log,
  standing: readonly StandInRight[]
): (instance: ProjectedInstance) => ProjectedInstance {
  return (instance) => {
    const definition = publishedByHash(log, instance.definitionVersion)?.definition
    return definition === undefined
      ? instance
      : withStanding(instance, instance.flow, definition, standing)
  }
}

const headOf = (log: Log): number => log.at(-1)?.seq ?? 0

/** One inbox item as the API returns it (VT-1, VT-2, S14). */
type InboxItem = {
  readonly instanceId: string
  readonly number: string
  readonly subject: string
  readonly flowSlug: string
  readonly step: string
  readonly state: string
  readonly holder?: string
  /** The person who is away and whose task it is (AS-8); absent for the reader's own. */
  readonly standsFor?: { readonly id: string; readonly displayName: string }
  /** The deadline of the task, from its escalation timer (VT-1, VT-2, SE-4); absent when the step sets none. */
  readonly dueAt?: number
  /** How many approvals a group step needs and has (AS-7); absent on any other step. */
  readonly required?: number
  readonly approvals?: number
  /** The parts that wait for the reader's decision (WF-6); absent when none does. */
  readonly parts?: readonly string[]
  readonly lastActivityAt: number
  /** The comments the reader has not seen (VT-8); absent when there are none. */
  readonly newComments?: number
  /** All the comments that the reader may read; absent when there are none. */
  readonly comments?: number
}

/**
 * Read the tab that a request names (VT-1). An absent tab is `my`, as the
 * contract declares; any other value is refused rather than guessed.
 */
function readInboxTab(value: string | undefined): InboxTab | undefined {
  if (value === undefined || value === '') return 'my'
  return value === 'my' || value === 'available' || value === 'started' ? value : undefined
}

/**
 * Map a task row and the instance status to the contract's inbox state
 * (VT-2, AS-2). The task projection records `available`, `opened` and
 * `completed`; the instance status answers when the current step has no task
 * row yet. A projection that records `skipped` or `sent-back` keeps that state
 * for the API even though this lane writes neither.
 */
function inboxState(taskState: string | null, instanceStatus: string): string {
  switch (taskState) {
    case 'available':
      return 'unopened'
    case 'opened':
      return 'opened'
    case 'completed':
      return 'completed'
    case 'skipped':
      return 'skipped'
    case 'sent-back':
      return 'sent-back'
    default:
      if (instanceStatus === 'draft') return 'draft'
      return instanceStatus === 'in-progress' ? 'opened' : 'unopened'
  }
}

/** Start the HTTP server on the configured address and return a drain handle. */
export async function serveHttp(config: Config): Promise<ServedHttp> {
  // The rules of a flow run synchronously, so their sandbox loads first (#296).
  await loadSandbox()
  const pool = createPool(config.databaseUrl)
  try {
    await claimStore(pool, config)
  } catch (error) {
    await pool.end()
    throw error
  }
  const hub = createHub()
  const app = createApp(config, pool, hub)
  const { hostname, port } = listenAddress(config)
  const server = serve({ fetch: app.fetch, hostname, port })
  // Asked for at once: the event comes while the log is read below, and a
  // server that misses it never reports that it serves and never drains (DE-3).
  const listening = new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  listening.catch(() => undefined)
  // The WebSocket channel rides the same server (RT-1), and this process
  // follows the log so a write by any process reaches its subscribers.
  attachRealtime(server as Server, hub)
  const stopFollowing = await followLog(hub, pool)
  await listening
  const address = server.address()
  const boundPort = typeof address === 'object' && address !== null ? address.port : port
  return {
    port: boundPort,
    close: async () => {
      await stopFollowing()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      releaseDirectoryPool(config, pool)
      await pool.end()
    },
  }
}

/** The issuer discovery URL, exposed for `doctor` (DE-5). */
export function issuerOf(config: Config): string {
  return issuerUrl(config)
}

/**
 * Resolve the request's credential to one principal and one session row
 * (ADR 0012). A bad or expired bearer token, a revoked cookie session and an
 * expired idle timeout all answer undefined, which the route turns into 401.
 */
async function authenticate(c: Context, pool: Pool, config: Config): Promise<Auth | undefined> {
  return authenticateHeaders(c.req.raw.headers, pool, config)
}

/**
 * Resolve the credential that a set of headers carries (ADR 0012, #260): the
 * bearer token, else the session cookie. A request and a WebSocket upgrade
 * authenticate the same way.
 */
async function authenticateHeaders(
  headers: Headers,
  pool: Pool,
  config: Config,
  use: { readonly touch: boolean } = { touch: true }
): Promise<Auth | undefined> {
  const authorization = headers.get('authorization') ?? undefined
  if (authorization?.toLowerCase().startsWith('bearer ') === true) {
    const token = authorization.slice('bearer '.length).trim()
    // #224: an empty bearer header is not a credential. The browser sends the
    // session cookie, and the generated client omits the header when it has no
    // token; a request that still carries an empty one falls through to the
    // cookie instead of failing before it reaches it.
    if (token === '') return authenticateCookie(headers, pool, config, use)
    if (isAgentKey(token)) {
      const principal = await principalOfKey(pool, config, token)
      return principal === undefined ? undefined : { kind: 'agent', principal }
    }
    // A demo server issues no access token. The CLI carries its session id.
    if (isDemo(config)) {
      const auth = await authenticateSession(token, pool, config, use)
      return auth?.kind === 'cookie' ? { ...auth, kind: 'bearer' } : undefined
    }
    let principal: Principal
    try {
      principal = await principalFromToken(config, token)
    } catch {
      return undefined
    }
    const now = Date.now()
    const expiresAt = tokenExpiry(token)
    if (expiresAt !== undefined && expiresAt <= now) return undefined
    await upsertPrincipal(pool, principal)
    const session = await upsertBearerSession(pool, {
      principalId: principal.id,
      tokenHash: hashToken(token),
      at: now,
      expiresAt: expiresAt ?? now + 5 * 60_000,
    })
    // A revoked row stays revoked: logout must not be undone by the next
    // request that carries the same token (ID-5).
    if (session.revokedAt !== null) return undefined
    return { kind: 'bearer', principal, session }
  }

  return authenticateCookie(headers, pool, config, use)
}

/** Resolve the session cookie to one principal and one session row (ADR 0012, #224). */
async function authenticateCookie(
  headers: Headers,
  pool: Pool,
  config: Config,
  use?: { readonly touch: boolean }
): Promise<Auth | undefined> {
  const sessionId = cookieValue(headers.get('cookie'), config.session.cookieName)
  if (sessionId === undefined) return undefined
  return authenticateSession(sessionId, pool, config, use)
}

/** Resolve a session id to its principal, while the session is live (ADR 0012). */
async function authenticateSession(
  sessionId: string,
  pool: Pool,
  config: Config,
  use: { readonly touch: boolean } = { touch: true }
): Promise<Auth | undefined> {
  const session = await sessionById(pool, sessionId)
  if (session === undefined || session.revokedAt !== null) return undefined
  const now = Date.now()
  if (session.expiresAt <= now) return undefined
  if (session.lastSeenAt + config.session.idleMinutes * 60_000 <= now) return undefined
  const principal = await principalById(pool, session.principalId)
  if (principal === undefined) return undefined
  if (!use.touch) return { kind: 'cookie', principal, session }
  await touchSession(pool, session.id, now)
  return { kind: 'cookie', principal, session: { ...session, lastSeenAt: now } }
}

/** The value of one cookie in a Cookie header, or undefined when it is absent. */
function cookieValue(header: string | null, name: string): string | undefined {
  if (header === null) return undefined
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return undefined
}

/** The callback URL: the configured public URL, never the request's Host. */
function callbackUrl(config: Config): string {
  return `${config.publicUrl}/api/v1/auth/callback`
}

/**
 * Only a path of this server may be a return target (ID-2). A browser drops a
 * tab and resolves `.` before it follows an address, so the path is read the
 * way a browser reads it: `/\t/host` and `/.//host` both name another host.
 */
function safeReturnTo(value: string | undefined): string {
  const here = 'http://local.invalid'
  if (value?.startsWith('/') !== true || !URL.canParse(value, here)) return '/'
  const url = new URL(value, here)
  if (url.origin !== here || url.pathname.startsWith('//')) return '/'
  return `${url.pathname}${url.search}${url.hash}`
}

/** The SHA-256 of an access token, so the session stores no token (ADR 0012). */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Encrypt a refresh token for the session row (#218, ADR 0012). An absent or
 * invalid key stores nothing: the local session still works and logout ends
 * only the local session.
 */
function encryptStoredRefreshToken(config: Config, token: string): string | undefined {
  if (!validEncryptionKey(config.session.encryptionKey)) return undefined
  return encryptToken(config.session.encryptionKey, token)
}

/**
 * Decrypt a stored refresh token, or undefined when the key is absent or the
 * value does not decrypt. The caller has already revoked the local session, so
 * a failed decryption skips the identity provider logout (#218).
 */
function decryptStoredRefreshToken(config: Config, stored: string | null | undefined) {
  if (stored === null || stored === undefined) return undefined
  if (!validEncryptionKey(config.session.encryptionKey)) return undefined
  try {
    return decryptToken(config.session.encryptionKey, stored)
  } catch {
    return undefined
  }
}

/** Whether a principal may see the steps of a flow that has no submission for them yet (#292, I8). */
function mayReadBoard(grants: readonly Grant[], slug: string): boolean {
  return mayReadFlow(grants, slug) || authorize(grants, 'instance.read', `flow:${slug}`)
}

function noPublishedFlow(c: Context, slug: string): Response {
  return c.json({ error: `there is no published flow with the slug ${slug}` }, 404)
}

function noBoard(c: Context, slug: string): Response {
  return c.json(
    { error: `reading the board requires flow.read or instance.read on flow:${slug}` },
    403
  )
}

/** A CSV file that is sent while it is read (VT-9). */
function csvFile(c: Context, name: string, lines: AsyncIterable<string>): Response {
  const safe = name.replace(/[^\w.-]+/g, '-')
  const encoder = new TextEncoder()
  const parts = lines[Symbol.asyncIterator]()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = await parts.next()
      if (part.done === true) controller.close()
      else controller.enqueue(encoder.encode(part.value))
    },
    async cancel() {
      await parts.return?.()
    },
  })
  return c.body(body, 200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${safe}.csv"`,
    'cache-control': 'private, no-store',
  })
}

/** Who reads the board (#292): the session's principal, now, with the directory for a missing name. */
function boardReader(config: Config, auth: Pick<Auth, 'principal'>): BoardReader {
  return {
    principal: auth.principal,
    now: Date.now(),
    timeZone: config.timeZone,
    lookup: (id) => directoryUser(config, id),
  }
}

/** Whether a principal may read a flow, its draft or its publication (#220, I8). */
function mayReadFlow(grants: readonly Grant[], slug: string): boolean {
  return FLOW_READ_SCOPES.some((scope) => authorize(grants, scope, `flow:${slug}`))
}

/** Whether a principal may read the draft of a flow (#220, DF-3, DF-5, I8). */
function mayReadDraft(grants: readonly Grant[], slug: string): boolean {
  return ['flow.read', 'flow.edit', 'flow.build'].some((scope) =>
    authorize(grants, scope, `flow:${slug}`)
  )
}

/** The change class from the current draft to the next one (#220, DF-5). */
function changesForPush(flow: Flow, definition: FlowDefinition): readonly DefinitionChange[] {
  return flow.draft === undefined
    ? [{ class: 'structural', message: 'the first draft was created', path: '/' }]
    : classifyChange(flow.draft, definition)
}

/** The change class from the newest publication to the draft (#220, DF-5). */
function changesForPublish(flow: Flow): readonly DefinitionChange[] {
  const latest = flow.versions[flow.versions.length - 1]
  return latest === undefined
    ? [{ class: 'structural', message: 'the first publication created the flow', path: '/' }]
    : classifyChange(latest.definition, flow.draft ?? latest.definition)
}

/**
 * Whether the acting principal may make a classified change (#220, DF-5, D2).
 * A structural change needs `flow.build`; an edit-class change needs
 * `flow.edit` or `flow.build`.
 */
function changeAllowed(
  grants: readonly Grant[],
  slug: string,
  changes: readonly DefinitionChange[]
): boolean {
  const resource = `flow:${slug}`
  if (changes.some((change) => change.class === 'structural')) {
    return authorize(grants, 'flow.build', resource)
  }
  return authorize(grants, 'flow.edit', resource) || authorize(grants, 'flow.build', resource)
}

/** The reason that a flow change needs a scope, in plain language (#220). */
function refusalFor(slug: string, changes: readonly DefinitionChange[]): string {
  const resource = `flow:${slug}`
  return changes.some((change) => change.class === 'structural')
    ? `the change is structural; it requires the scope flow.build on ${resource}`
    : `the change is edit-class; it requires the scope flow.edit on ${resource}`
}

/** Whether a state-changing request carries the cookie session's CSRF token (ADR 0012). */
function csrfOk(c: Context, auth: Auth): boolean {
  return auth.kind !== 'cookie' || c.req.header('x-csrf-token') === auth.session.csrfToken
}

/** One 403 body for a state-changing request without its CSRF token (ADR 0012). */
function csrfRefused(c: Context) {
  return c.json({ error: 'the CSRF token is missing or invalid' }, 403)
}

/** Read a JSON object body, or undefined when the body is not one (#220). */
async function readJsonObject(c: Context): Promise<Record<string, unknown> | undefined> {
  try {
    const body = await readJson(c)
    return isRecord(body) ? body : undefined
  } catch (error) {
    if (error instanceof HTTPException) throw error
    return undefined
  }
}

/** Read the body of `POST /api/v1/admin/users` (#228, #267, ID-6, AS-1). */
function readCreateUser(
  body: Record<string, unknown>
): { email: string; displayName: string; sendInvite: boolean; managerId?: string } | undefined {
  const { email, displayName, sendInvite, groups, managerId } = body
  if (typeof email !== 'string' || !email.includes('@')) return undefined
  if (typeof displayName !== 'string' || displayName.trim() === '') return undefined
  if (typeof sendInvite !== 'boolean') return undefined
  if (
    groups !== undefined &&
    (!Array.isArray(groups) || !groups.every((group) => typeof group === 'string' && group !== ''))
  ) {
    return undefined
  }
  if (managerId !== undefined && (typeof managerId !== 'string' || managerId.trim() === '')) {
    return undefined
  }
  return {
    email: email.trim(),
    displayName: displayName.trim(),
    sendInvite,
    ...(typeof managerId === 'string' ? { managerId: managerId.trim() } : {}),
  }
}

/** Read the body of `POST /api/v1/flows` (#220). */
function readCreateFlow(
  body: Record<string, unknown>
): { slug: string; title?: string } | undefined {
  const { slug, title } = body
  if (typeof slug !== 'string' || slug.trim() === '' || slug.includes('/')) return undefined
  if (title !== undefined && typeof title !== 'string') return undefined
  return { slug, ...(title === undefined ? {} : { title }) }
}

/** Read the body of `PUT /api/v1/flows/{slug}/draft` (#220, I5). */
function readDraftWrite(
  body: Record<string, unknown>
): { version: number; definition: unknown; baseHash?: string; autosave: boolean } | undefined {
  const { version, definition, baseHash, autosave = false } = body
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return undefined
  if (!isRecord(definition)) return undefined
  if (baseHash !== undefined && (typeof baseHash !== 'string' || baseHash === '')) return undefined
  if (typeof autosave !== 'boolean') return undefined
  return { version, definition, autosave, ...(baseHash === undefined ? {} : { baseHash }) }
}

/** Read the body of `POST /api/v1/flows/{slug}/publish` (#220, I5). */
function readPublish(body: Record<string, unknown>): { version: number } | undefined {
  const { version } = body
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return undefined
  return { version }
}

/** Whether a value is a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** An operation of a request, with the agent that made it for the person (AG-2). */
function through({ agent }: Principal, operation: Operation): Operation {
  return agent === undefined ? operation : { ...operation, via: agent.id }
}

/** Append an operation, or answer false when what it was decided on moved on (I5). */
const appendedOn = (pool: Pool, operation: Operation, basis: AppendBasis): Promise<boolean> =>
  stillFresh(appendOperation(pool, operation, basis))

/** Save the draft beside the log (ADR 0022), or answer false when it moved on (I5). */
const savedOn = (
  pool: Pool,
  operation: Operation,
  basis: NonNullable<AppendBasis['flow']>
): Promise<boolean> => stillFresh(saveDraft(pool, operation, basis))

/** Whether a write landed; false when what it was decided on moved on (I5). */
async function stillFresh(write: Promise<unknown>): Promise<boolean> {
  try {
    await write
    return true
  } catch (error) {
    if (error instanceof StaleBasis) return false
    throw error
  }
}

/** The answer to a write on a draft that another write left first (S03): read it, merge and retry. */
function flowMoved(c: Context, slug: string) {
  return c.json({ error: `the flow ${slug} changed since it was read`, code: 'version-stale' }, 409)
}

/** One 401 body, the same shape for every credential (ADR 0012). */
function unauthorized(c: Context) {
  return c.json({ error: 'there is no session; sign in first' }, 401)
}

/** Whether a read asked for the flow's configuration changes (VT-5). */
function includesChanges(value: string | undefined): boolean {
  return value === '1' || value === 'true'
}

/** A query value that names something, or undefined for an absent or empty one. */
function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value
}

/**
 * One point of a flow's history from a query parameter (DF-6, #264): a
 * positive version number or `draft`; absent gives undefined, anything else
 * gives null.
 */
function versionRefOf(value: string | undefined): VersionRef | undefined | null {
  const text = nonEmpty(value)
  if (text === undefined) return undefined
  if (text === 'draft') return 'draft'
  const number = Number(text)
  return Number.isInteger(number) && number >= 1 ? number : null
}

/** The message of an unknown error. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
