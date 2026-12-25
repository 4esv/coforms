// VT-1, VT-11, ID-6, A4, DE-2: what the frame of the interface shows on every
// page: whose installation this is, what the person is here, what waits for
// them, and which parts of the product this installation uses. It is no
// permission: the engine authorizes every read and every write (A9, I8).

import type { Pool } from 'pg'
import { absencesOf, awayAt } from '../engine/absence.js'
import { coversFlow, narrowFlows } from '../engine/agents.js'
import { authorize, type Grant } from '../engine/authorize.js'
import { describeAbsences } from './absences.js'
import type { Config } from './config.js'
import { readConnectors } from './connectors.js'
import { clearedSeedIds, type Principal, readInboxRows, readLog } from './db.js'
import { organizationName } from './demoSignIn.js'
import { isDemo } from './directory.js'
import { FILE_EXTENSIONS, FILE_TYPES, maxFileBytes } from './files.js'
import { countUnread } from './notifications.js'
import { standInRows } from './standing.js'
import { VERSION } from './version.js'

const START = 'instance.start'

/** The words for what a person does here, from the widest right that they hold. */
export function roleLabel(grants: readonly Grant[]): string {
  const holds = (test: (scope: string) => boolean): boolean =>
    grants.some((grant) => grant.scopes.some(test))
  if (authorize(grants, 'org.grants', 'org')) return 'Administrator'
  if (holds((scope) => scope === 'flow.build' || scope === 'flow.edit')) return 'Form owner'
  // A group that starts requests is everybody. What it may answer, such as a
  // question to the person who asked, makes nobody an approver.
  const everybody = new Set(
    grants
      .filter((grant) => grant.principal.startsWith('group:') && grant.scopes.includes(START))
      .map((grant) => grant.principal)
  )
  const decides = grants.some(
    (grant) =>
      !everybody.has(grant.principal) &&
      grant.scopes.some((scope) => scope.startsWith('step.outcome:'))
  )
  if (decides) return 'Approver'
  if (holds((scope) => scope === 'instance.read')) return 'Auditor'
  return 'Member'
}

/** Everything that the session says beside the person and their grants. */
export async function sessionExtras(
  pool: Pool,
  config: Config,
  principal: Principal,
  grants: readonly Grant[]
) {
  const now = Date.now()
  const log = await readLog(pool)
  const [mine, available, others, returned, cleared, unread, connectors, organization] =
    await Promise.all([
      readInboxRows(pool, 'my', principal.id),
      readInboxRows(pool, 'available', principal.id),
      // The tasks of the people who are away and for whom the person stands in (AS-8).
      Promise.all(
        (['my', 'available'] as const).map((tab) => standInRows(pool, log, tab, principal.id, now))
      ),
      // A request that came back is a draft of its starter again (ADR 0014).
      pool.query<{ id: string; flow: string }>(
        `select id, flow_slug as flow from instances
       where starter = $1 and status = 'draft' and (revisions->>current_step)::int > 1`,
        [principal.id]
      ),
      clearedSeedIds(pool, 'instance'),
      countUnread(pool, principal),
      readConnectors(pool),
      organizationName(config),
    ])
  const running = awayAt(log, now)
  const [standsInFor, own] = await Promise.all(
    [
      running.filter((absence) => absence.standIn === principal.id),
      // Their own is there also while the stand-in has left, so that they can choose another.
      absencesOf(log).filter(
        (absence) => absence.person === principal.id && absence.from <= now && now < absence.until
      ),
    ].map((absences) => describeAbsences(pool, config, log, narrowFlows(absences, principal.agent)))
  )
  const { agent } = principal
  return {
    organization,
    role: roleLabel(grants),
    inbox: new Set(
      [
        ...[...mine, ...available, ...others.flat()].map((row) => ({
          id: row.instanceId,
          flow: row.flowSlug,
        })),
        ...returned.rows,
      ]
        .filter(({ id, flow }) => !cleared.has(id) && (!agent || coversFlow(agent, flow)))
        .map(({ id }) => id)
    ).size,
    // For whom the person stands in now, and their own absences that run (AS-8).
    standsInFor,
    away: own,
    unread,
    features: {
      mail: config.mail.smtpUrl.trim() !== '',
      connectors: connectors.size > 0,
      demo: isDemo(config),
      agents: config.agents.enabled,
    },
    limits: {
      fileBytes: maxFileBytes(config),
      fileTypes: FILE_TYPES,
      fileExtensions: FILE_EXTENSIONS,
    },
    version: VERSION,
  }
}
