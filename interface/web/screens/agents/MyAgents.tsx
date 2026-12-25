// The agents of the reader, a part of their preferences (S19, AG-1, AG-5).

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { type ReactNode, useState } from 'react'
import { useMyAgents } from '../../data/agents.js'
import { EmptyState, ErrorState, PageSection, TextSkeleton } from '../../ui/page.js'
import { AddAgent } from './AddAgent.js'
import { AgentTable } from './AgentTable.js'

export function MyAgents(): ReactNode {
  const { data, problem, reload } = useMyAgents()
  const [adding, setAdding] = useState(false)
  if (data === undefined) {
    return problem === undefined ? (
      <TextSkeleton lines={6} />
    ) : (
      <ErrorState problem={problem} what="Your agents" onRetry={() => void reload()} />
    )
  }
  const add = data.enabled ? (
    <Button label="Add agent" size="sm" data-add-agent="" onClick={() => setAdding(true)} />
  ) : null
  return (
    <PageSection
      title="Agents"
      note="Programs that work for you with a key of their own"
      {...(data.agents.length === 0 ? {} : { actions: add })}
    >
      {data.enabled ? null : (
        <Banner
          status="info"
          title="Agents are off on this server"
          description="No key works, and nobody can add an agent. An administrator can switch them on."
        />
      )}
      {data.agents.length === 0 ? (
        <EmptyState
          compact
          title="No agents"
          description="An agent can read for you, fill in forms and prepare decisions. Every decision stays yours."
          action={add}
        />
      ) : (
        <AgentTable agents={data.agents} />
      )}
      {adding ? <AddAgent longest={data.longestDays} onClose={() => setAdding(false)} /> : null}
    </PageSection>
  )
}
