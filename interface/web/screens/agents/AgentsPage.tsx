// The agents of everybody (AG-5): whose each is, what it may do, when it was
// last used, and a way to end it. Each person makes their own.

import { Banner } from '@astryxdesign/core/Banner'
import type { ReactNode } from 'react'
import { useAllAgents } from '../../data/agents.js'
import { to } from '../../lib/addresses.js'
import { count } from '../../lib/words.js'
import { EmptyState, ErrorState, NoAccess, Page, PageHeader, TextSkeleton } from '../../ui/page.js'
import { AgentTable } from './AgentTable.js'
import css from './agents.module.css'

export default function AgentsPage(): ReactNode {
  const { data, problem, reload } = useAllAgents()
  const active = data?.agents.filter((agent) => agent.state === 'active').length ?? 0
  return (
    <Page
      header={
        <PageHeader
          title="Agents"
          {...(data === undefined ? {} : { facts: [count(active, 'active agent')] })}
          more={[{ label: 'My agents', href: to.preferences('agents') }]}
        />
      }
    >
      {problem?.kind === 'no-access' ? (
        <NoAccess reason="Only an administrator can see the agents of everybody." />
      ) : data === undefined ? (
        problem === undefined ? (
          <TextSkeleton lines={8} />
        ) : (
          <ErrorState problem={problem} what="The agents" onRetry={() => void reload()} />
        )
      ) : (
        <div className={css.everybody}>
          {data.enabled ? null : (
            <Banner
              status="info"
              title="Agents are off on this server"
              description="No key works, and nobody can add an agent."
            />
          )}
          {data.agents.length === 0 ? (
            <EmptyState
              title="No agents"
              description="Every person can add agents that work for them, under Preferences. They all stand here."
            />
          ) : (
            <AgentTable agents={data.agents} everybody />
          )}
        </div>
      )}
    </Page>
  )
}
