// What one agent did (AG-2): its events, newest first, each with the request or
// the form that it was about.

import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useState } from 'react'
import { type AuditEntry, readAgentActivity } from '../../../client/client.js'
import type { Agent } from '../../data/agents.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { useQuery } from '../../lib/query.js'
import { SideSheet } from '../../ui/dialogs.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../ui/page.js'
import { Timeline } from '../../ui/timeline.js'
import css from './agents.module.css'

const PAGE = 50

function target({ target: { type, id, label } }: AuditEntry): ReactNode {
  if (type === 'request') return <Link href={to.request(label)}>{label}</Link>
  if (type === 'form') return <Link href={to.form(id)}>{label}</Link>
  return label
}

export function AgentActivity(props: {
  readonly agent: Agent
  readonly onClose: () => void
}): ReactNode {
  const { agent } = props
  const first = useQuery(['agents', agent.id, 'activity'], () =>
    readAgentActivity(agent.id, undefined, PAGE)
  )
  const [older, setOlder] = useState<{
    readonly items: readonly AuditEntry[]
    readonly next: number | undefined
  }>({ items: [], next: undefined })
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const next = older.items.length === 0 ? first.data?.nextBefore : older.next
  const items = [...(first.data?.items ?? []), ...older.items]
  return (
    <SideSheet open title={`What ${agent.name} did`} onClose={props.onClose}>
      <div data-agent-activity={agent.id}>
        {first.data === undefined ? (
          first.problem === undefined ? (
            <TextSkeleton lines={6} />
          ) : (
            <ErrorState
              compact
              problem={first.problem}
              what="What it did"
              onRetry={() => void first.reload()}
            />
          )
        ) : items.length === 0 ? (
          <EmptyState
            compact
            title="Nothing so far"
            description="Every change that it makes for you stands here. Reading is not recorded."
          />
        ) : (
          <Timeline
            items={items.map((entry) => ({
              key: entry.seq,
              at: entry.at,
              type: entry.type,
              who: entry.action,
              what: target(entry),
              quote: entry.comment ?? entry.reason,
            }))}
          />
        )}
        {problem === undefined ? null : <ErrorState compact problem={problem} what="The rest" />}
        {next === undefined ? null : (
          <div className={css.more}>
            <Button
              label="Show earlier"
              size="sm"
              clickAction={async () => {
                try {
                  const page = await readAgentActivity(agent.id, next, PAGE)
                  setProblem(undefined)
                  setOlder((held) => ({
                    items: [...held.items, ...page.items],
                    next: page.nextBefore,
                  }))
                } catch (error: unknown) {
                  setProblem(problemOf(error))
                }
              }}
            />
          </div>
        )}
      </div>
    </SideSheet>
  )
}
