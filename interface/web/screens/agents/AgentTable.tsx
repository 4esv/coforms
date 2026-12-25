// The agents of one person or of everybody: what each may do, where, when it
// was last used and when it ends, with a way to end it and to read what it did.

import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { type ReactNode, useMemo, useState } from 'react'
import { endAgent, endAnyAgent } from '../../../client/client.js'
import {
  type Agent,
  byStanding,
  formsOfAgent,
  permissionWords,
  stateOfAgent,
} from '../../data/agents.js'
import { attempt } from '../../data/people.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { invalidate } from '../../lib/query.js'
import { navigate } from '../../lib/router.js'
import { useToast } from '../../lib/toast.js'
import { humanize } from '../../lib/words.js'
import { ActionDialog } from '../../ui/dialogs.js'
import { type InsetColumn, InsetTable } from '../../ui/inset.js'
import { None, Person, StatusText, When } from '../../ui/status.js'
import { pixel, proportional } from '../../ui/table.js'
import { AgentActivity } from './AgentActivity.js'

export function AgentTable(props: {
  readonly agents: readonly Agent[]
  /** The agents of everybody, for an administrator: whose each is stands in the table. */
  readonly everybody?: boolean
}): ReactNode {
  const { everybody = false } = props
  const toast = useToast()
  const forms = useForms()
  const [ending, setEnding] = useState<Agent | undefined>(undefined)
  const [reading, setReading] = useState<Agent | undefined>(undefined)
  const rows = useMemo(() => byStanding(props.agents), [props.agents])
  const titles = useMemo(
    () => new Map((forms.data ?? []).map((form) => [form.slug, form.title ?? humanize(form.slug)])),
    [forms.data]
  )
  const menu = (agent: Agent): ReactNode => (
    <MoreMenu
      label={`More about ${agent.name}`}
      size="sm"
      alignment="end"
      data-agent-menu={agent.id}
      items={[
        {
          label: 'What it did',
          onClick: () => (everybody ? navigate(to.audit({ agent: agent.id })) : setReading(agent)),
        },
        ...(agent.state === 'active'
          ? [
              { type: 'divider' as const },
              {
                label: 'End…',
                variant: 'destructive' as const,
                onClick: () => setEnding(agent),
              },
            ]
          : []),
      ]}
    />
  )
  const columns: readonly InsetColumn<Agent>[] = [
    {
      key: 'name',
      label: 'Name',
      width: proportional(1, { minWidth: 140 }),
      by: (agent) => agent.name,
      cell: (agent) => <span className="truncate">{agent.name}</span>,
    },
    ...(everybody
      ? [
          {
            key: 'person',
            label: 'Acts for',
            width: pixel(168),
            by: (agent: Agent) => agent.person.displayName,
            cell: (agent: Agent) => <Person id={agent.person.id} name={agent.person.displayName} />,
          },
        ]
      : []),
    {
      key: 'may',
      label: 'May',
      width: pixel(200),
      leaves: 2,
      cell: (agent) => <span className="truncate">{permissionWords(agent.may)}</span>,
    },
    {
      key: 'forms',
      label: 'Forms',
      width: pixel(176),
      leaves: 3,
      cell: (agent) => <span className="truncate">{formsOfAgent(agent, titles)}</span>,
    },
    {
      key: 'state',
      label: 'Status',
      width: pixel(96),
      by: (agent) => stateOfAgent(agent).label,
      cell: (agent) => <StatusText status={stateOfAgent(agent)} />,
    },
    {
      key: 'used',
      label: 'Last used',
      width: pixel(104),
      leaves: 1,
      by: (agent) => agent.lastUsedAt,
      cell: (agent) =>
        agent.lastUsedAt === undefined ? (
          <None label="Never used" />
        ) : (
          <When at={agent.lastUsedAt} />
        ),
    },
    {
      key: 'ends',
      label: 'Ends',
      width: pixel(104),
      by: (agent) => agent.endedAt ?? agent.expiresAt,
      cell: (agent) => <When at={agent.endedAt ?? agent.expiresAt} />,
    },
    { key: 'menu', label: '', width: pixel(48), align: 'end', cell: menu },
  ]
  return (
    <>
      <InsetTable
        label="Agents"
        rows={rows as Agent[]}
        rowKey={(agent) => agent.id}
        columns={columns}
        phone={(agent) => ({
          title: agent.name,
          detail: [
            ...(everybody ? [agent.person.displayName] : []),
            stateOfAgent(agent).label,
            permissionWords(agent.may),
            formsOfAgent(agent, titles),
          ].join(' · '),
          fact: menu(agent),
        })}
      />
      {ending === undefined ? null : (
        <ActionDialog
          open
          title={`End ${ending.name}`}
          description={`Its key stops working at once, and it cannot be started again. What it prepared${everybody ? ` for ${ending.person.displayName}` : ''} and what it did stay in every history.`}
          onClose={() => setEnding(undefined)}
          action={{
            label: 'End agent',
            destructive: true,
            onAction: async () => {
              const refused = await attempt(() => (everybody ? endAnyAgent : endAgent)(ending.id))
              if (refused === undefined) {
                invalidate('agents')
                toast({ body: `${ending.name} is ended` })
              }
              return refused
            },
          }}
        />
      )}
      {reading === undefined ? null : (
        <AgentActivity agent={reading} onClose={() => setReading(undefined)} />
      )}
    </>
  )
}
