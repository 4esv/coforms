// One connection: what it is for, what it can do, what it was asked, and how to
// put a failure right. Also the page that makes one and the page that edits one.

import { Banner } from '@astryxdesign/core/Banner'
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs'
import { Button } from '@astryxdesign/core/Button'
import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import { Link } from '@astryxdesign/core/Link'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useToast } from '@astryxdesign/core/Toast'
import { type FormEvent, type ReactNode, useState } from 'react'
import { readInstance } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { invalidate, useQuery } from '../../lib/query.js'
import { navigate, type ScreenProps, useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count, humanize } from '../../lib/words.js'
import { Confirm, SideSheet } from '../../ui/dialogs.js'
import { ViewTabs } from '../../ui/filters.js'
import {
  EmptyState,
  ErrorState,
  Page,
  PageHeader,
  PageSection,
  TextSkeleton,
} from '../../ui/page.js'
import { None, StatusBadge, StatusText, When } from '../../ui/status.js'
import {
  type Call,
  type Connection,
  changeConnection,
  type OperationChoice,
  sendAgain,
  type TryAnswer,
  testRead,
} from './api.js'
import { ConnectionForm } from './ConnectionForm.js'
import css from './connections.module.css'
import { SecretLines } from './SecretLines.js'
import { type UsedIn, useConnections, useUses } from './useConnections.js'
import {
  failedCall,
  healthOf,
  outcomeWords,
  PRESETS,
  presetNamed,
  presetOf,
  typeOf,
} from './words.js'

export default function ConnectionPage({ params }: ScreenProps): ReactNode {
  const name = params.name ?? ''
  const [search] = useSearch()
  const connections = useConnections()
  const { demoPeople } = useSession()
  const taken = (connections.data ?? []).map((one) => one.name)
  if (name === 'new') {
    const preset = presetNamed(search.get('type')) ?? 'http'
    return (
      <Shape title={`New connection: ${PRESETS[preset].label}`} crumb="New connection" width="text">
        <ConnectionForm preset={preset} taken={taken} />
      </Shape>
    )
  }
  const connection = connections.data?.find((one) => one.name === name)
  if (connection === undefined) {
    return (
      <Shape title={humanize(name)} crumb={humanize(name)}>
        {connections.problem !== undefined && connections.data === undefined ? (
          <ErrorState
            problem={connections.problem}
            what="The connection"
            onRetry={() => void connections.reload()}
          />
        ) : connections.data === undefined ? (
          <div className={css.body}>
            <TextSkeleton lines={8} />
          </div>
        ) : (
          <EmptyState
            title="This connection does not exist"
            action={<Button label="All connections" href={to.connections()} />}
          />
        )}
      </Shape>
    )
  }
  const { definition } = connection
  const preset = presetOf(definition)
  if (
    search.get('edit') !== null &&
    definition?.kind === 'http' &&
    preset !== 'sql' &&
    demoPeople === undefined
  ) {
    return (
      <Shape title={`Edit ${humanize(name)}`} crumb={humanize(name)} width="text">
        <ConnectionForm preset={preset} taken={taken} held={{ name, definition }} />
      </Shape>
    )
  }
  return <Record connection={connection} />
}

function Shape(props: {
  readonly title: string
  readonly crumb: string
  readonly badge?: ReactNode
  readonly actions?: ReactNode
  readonly tabs?: ReactNode
  readonly width?: 'full' | 'text'
  readonly children: ReactNode
}): ReactNode {
  return (
    <Page
      width={props.width ?? 'full'}
      header={
        <>
          <div className={css.crumbs}>
            <Breadcrumbs variant="supporting">
              <BreadcrumbItem href={to.connections()}>Connections</BreadcrumbItem>
              <BreadcrumbItem isCurrent>{props.crumb}</BreadcrumbItem>
            </Breadcrumbs>
          </div>
          <PageHeader
            title={props.title}
            badge={props.badge}
            actions={props.actions}
            {...(props.tabs === undefined ? {} : { tabs: props.tabs })}
          />
        </>
      }
    >
      {props.children}
    </Page>
  )
}

function Record({ connection }: { readonly connection: Connection }): ReactNode {
  const { name, definition, calls = [] } = connection
  const [search, change] = useSearch()
  const { me, demoPeople } = useSession()
  const toast = useToast()
  const uses = useUses([connection])?.get(name)
  const [removing, setRemoving] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const health = healthOf(connection)
  const failed = calls.filter(failedCall).length
  const tab = ['operations', 'calls'].find((one) => one === search.get('tab')) ?? 'overview'
  const changeable = demoPeople === undefined
  const remove = async (): Promise<void> => {
    const refused = await changeConnection(me.id, name, undefined)
    setProblem(refused)
    if (refused !== undefined) return
    invalidate('connections')
    toast({ body: `${humanize(name)} is removed` })
    navigate(to.connections())
  }
  return (
    <Shape
      title={humanize(name)}
      crumb={humanize(name)}
      badge={<StatusBadge status={health.state} />}
      actions={
        changeable ? (
          <>
            {definition?.kind === 'http' ? (
              <Button label="Edit" size="sm" href={`${to.connections(name)}?edit=1`} />
            ) : null}
            <MoreMenu
              label="More actions"
              size="sm"
              alignment="end"
              items={[{ label: 'Remove connection', onClick: () => setRemoving(true) }]}
            />
          </>
        ) : null
      }
      tabs={
        <ViewTabs
          label="Parts"
          value={tab}
          onChange={(next) => change({ tab: next === 'overview' ? null : next })}
          views={[
            { key: 'overview', label: 'Overview' },
            { key: 'operations', label: 'Operations', count: connection.operations.length },
            { key: 'calls', label: 'Calls', count: calls.length },
          ]}
        />
      }
    >
      <div className={css.body}>
        {problem === undefined ? null : (
          <div role="alert">
            <Banner status="error" title={problem.message} />
          </div>
        )}
        {health.state.key === 'failing' && tab !== 'calls' ? (
          <Banner
            status="error"
            title={
              <>
                Calls fail{health.since === undefined ? '' : ' since '}
                <When at={health.since} />
              </>
            }
            description={`${health.reason}.`}
            endContent={
              <Button
                label={`Show ${count(failed, 'failed call')}`}
                size="sm"
                onClick={() => change({ tab: 'calls' })}
              />
            }
          />
        ) : null}
        {tab === 'overview' ? (
          <Overview connection={connection} uses={uses} />
        ) : tab === 'operations' ? (
          <Operations connection={connection} />
        ) : (
          <Calls connection={connection} />
        )}
      </div>
      <Confirm
        open={removing}
        title={`Remove ${humanize(name)}`}
        description={
          uses === undefined || uses.length === 0
            ? 'No published form uses it. The audit log keeps what it was.'
            : `${uses.map((form) => form.title).join(', ')} ${uses.length === 1 ? 'uses' : 'use'} it. Their steps can no longer send through it, and their lists fall back to the options in the form.`
        }
        actionLabel="Remove connection"
        onAction={() => void remove()}
        onClose={() => setRemoving(false)}
      />
    </Shape>
  )
}

function Overview(props: {
  readonly connection: Connection
  readonly uses: readonly UsedIn[] | undefined
}): ReactNode {
  const { connection, uses } = props
  const { definition, secretReady } = connection
  const preset = presetOf(definition)
  return (
    <>
      <PageSection title="General">
        <MetadataList columns="single" label={{ position: 'start', width: 128 }}>
          <MetadataListItem label="Type">{typeOf(connection)}</MetadataListItem>
          <MetadataListItem label="Purpose">
            {connection.purpose ?? <None label="Not written" />}
          </MetadataListItem>
          <MetadataListItem label="Address">
            {definition?.kind === 'http' ? (
              <span className={css.break}>{definition.url}</span>
            ) : (
              'In the secret'
            )}
          </MetadataListItem>
          <MetadataListItem label="Used in">
            {uses === undefined ? (
              <None label="Not known" />
            ) : uses.length === 0 ? (
              'No published form'
            ) : (
              <span className={css.links}>
                {uses.map((form) => (
                  <Link key={form.slug} href={to.editForm(form.slug, 'workflow')}>
                    {form.title}
                  </Link>
                ))}
              </span>
            )}
          </MetadataListItem>
        </MetadataList>
      </PageSection>
      <PageSection title="Authentication">
        {definition?.secret === undefined ? (
          <p className={css.quiet}>This connection needs no secret.</p>
        ) : (
          <>
            <MetadataList columns="single" label={{ position: 'start', width: 128 }}>
              <MetadataListItem label="Secret">
                <code>{definition.secret}</code>
              </MetadataListItem>
              <MetadataListItem label="Value">
                <StatusText
                  status={
                    secretReady === false
                      ? { key: 'missing', label: 'Not set on the server', tone: 'warning' }
                      : { key: 'set', label: 'Set on the server', tone: 'success' }
                  }
                />
              </MetadataListItem>
            </MetadataList>
            {secretReady === false && preset !== 'sql' && definition.kind === 'http' ? (
              <SecretLines preset={preset} secret={definition.secret} address={definition.url} />
            ) : (
              <p className={css.quiet}>The value stays on the server and is never shown.</p>
            )}
          </>
        )}
      </PageSection>
    </>
  )
}

function Operations({ connection }: { readonly connection: Connection }): ReactNode {
  const { definition } = connection
  const [tested, setTested] = useState<OperationChoice | undefined>(undefined)
  const { demoPeople } = useSession()
  const requestOf = (name: string): string | undefined => {
    if (definition?.kind !== 'http') return undefined
    const operation = definition.operations.find((one) => one.name === name)
    return operation === undefined ? undefined : `${operation.method} ${operation.path}`
  }
  return (
    <PageSection
      title="Operations"
      note="A test runs an operation that reads. One that sends data cannot be tested here."
    >
      <div className={css.scroll}>
        <table className={css.table}>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Access</th>
              {definition?.kind === 'http' ? <th scope="col">Request</th> : null}
              <th scope="col">Parameters</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {connection.operations.map((operation) => (
              <tr key={operation.name} data-operation={operation.name}>
                <td>{humanize(operation.name)}</td>
                <td>{operation.access === 'read' ? 'Reads' : 'Sends'}</td>
                {definition?.kind === 'http' ? (
                  <td>
                    <code>{requestOf(operation.name)}</code>
                  </td>
                ) : null}
                <td>
                  {operation.parameters.length === 0 ? (
                    <None />
                  ) : (
                    operation.parameters.map(humanize).join(', ')
                  )}
                </td>
                <td className={css.act}>
                  {operation.access === 'read' && demoPeople === undefined ? (
                    <Button
                      label="Test"
                      aria-label={`Test ${humanize(operation.name)}`}
                      size="sm"
                      onClick={() => setTested(operation)}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {definition?.kind === 'sql'
        ? definition.operations.map((operation) => (
            <CodeBlock
              key={operation.name}
              title={humanize(operation.name)}
              code={operation.query}
              language="sql"
              hasLanguageLabel={false}
              size="sm"
              width="100%"
              isWrapped
            />
          ))
        : null}
      <SideSheet
        open={tested !== undefined}
        title={tested === undefined ? 'Test' : `Test ${humanize(tested.name)}`}
        width={520}
        onClose={() => setTested(undefined)}
      >
        {tested === undefined ? null : (
          <Test key={tested.name} connection={connection.name} operation={tested} />
        )}
      </SideSheet>
    </PageSection>
  )
}

/** Ask the other system now. Nothing of the answer is kept. */
function Test(props: {
  readonly connection: string
  readonly operation: OperationChoice
}): ReactNode {
  const { connection, operation } = props
  const { me } = useSession()
  const asked = operation.parameters.filter((name) => name !== 'user')
  const [values, setValues] = useState<Readonly<Record<string, string>>>({})
  const [running, setRunning] = useState(false)
  const [answer, setAnswer] = useState<TryAnswer | undefined>(undefined)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const run = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setRunning(true)
    setProblem(undefined)
    setAnswer(undefined)
    try {
      setAnswer(
        await testRead(
          connection,
          operation.name,
          Object.fromEntries(asked.flatMap((name) => (values[name] ? [[name, values[name]]] : [])))
        )
      )
    } catch (error: unknown) {
      setProblem(problemOf(error))
    }
    setRunning(false)
    // The call is on the list of the connection now.
    invalidate('connections')
  }
  const result = answer === undefined ? undefined : outcomeWords(answer.outcome)
  return (
    <form className={css.test} onSubmit={(event) => void run(event)}>
      {operation.parameters.includes('user') ? (
        <p className={css.quiet}>{`It runs as ${me.displayName}.`}</p>
      ) : null}
      {asked.map((name) => (
        <TextInput
          key={name}
          label={humanize(name)}
          value={values[name] ?? ''}
          onChange={(value) => setValues({ ...values, [name]: value })}
        />
      ))}
      <div>
        <Button type="submit" label="Run test" variant="primary" isLoading={running} />
      </div>
      <div aria-live="polite" className={css.answer} data-answer={answer?.outcome}>
        {problem === undefined ? null : <Banner status="error" title={problem.message} />}
        {result === undefined ? null : result.key === 'failed' ? (
          <Banner status="error" title={`${result.label}.`} />
        ) : (
          <>
            <StatusText status={{ ...result, label: 'The other system answered' }} />
            {answer?.answer === undefined ? null : (
              <CodeBlock
                title="Answer"
                code={JSON.stringify(answer.answer, null, 2)}
                language="json"
                hasLanguageLabel={false}
                size="sm"
                width="100%"
                maxHeight={420}
              />
            )}
          </>
        )}
      </div>
    </form>
  )
}

function Calls({ connection }: { readonly connection: Connection }): ReactNode {
  const calls = [...(connection.calls ?? [])].sort((a, b) => b.at - a.at)
  const ids = [...new Set(calls.flatMap((call) => call.instanceId ?? []))]
  // The call names the request by its id; people know it by its number.
  const numbers = useQuery(
    ids.length === 0 ? null : ['connections', 'numbers', ...ids],
    async () =>
      new Map(
        (
          await Promise.all(
            ids.map(async (id) => {
              const view = await readInstance(id).catch(() => undefined)
              return view === undefined ? [] : [[id, view.number] as const]
            })
          )
        ).flat()
      ),
    { staleMs: 600_000 }
  )
  if (calls.length === 0) {
    return (
      <EmptyState
        title="No calls"
        description="The last ten calls of this connection are listed here."
      />
    )
  }
  return (
    <PageSection title="Calls" note="The last ten, the newest first.">
      <div className={css.scroll}>
        <table className={css.table}>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Operation</th>
              <th scope="col">Request</th>
              <th scope="col">Result</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {calls.map((call, index) => (
              <CallRow
                // biome-ignore lint/suspicious/noArrayIndexKey: two attempts can have one time
                key={`${call.at} ${index}`}
                connection={connection.name}
                call={call}
                number={numbers.data?.get(call.instanceId ?? '')}
                newest={
                  calls.findIndex(
                    (one) => one.instanceId === call.instanceId && one.operation === call.operation
                  ) === index
                }
              />
            ))}
          </tbody>
        </table>
      </div>
    </PageSection>
  )
}

function CallRow(props: {
  readonly connection: string
  readonly call: Call
  readonly number: string | undefined
  /** Only the last attempt of a call can be sent again. */
  readonly newest: boolean
}): ReactNode {
  const { connection, call, number } = props
  const toast = useToast()
  const [running, setRunning] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const send = async (): Promise<void> => {
    setRunning(true)
    const refused = await sendAgain(connection, call)
    setRunning(false)
    setProblem(refused)
    if (refused !== undefined) return
    toast({ body: 'The call is sent again' })
    invalidate('connections')
  }
  return (
    <tr data-call={call.outcome}>
      <td>
        <When at={call.at} />
      </td>
      <td>{humanize(call.operation)}</td>
      <td>
        {call.instanceId === undefined ? (
          <span className={css.quiet}>Test or form</span>
        ) : number === undefined ? (
          <None label="A request that you may not open" />
        ) : (
          <Link href={to.request(number)}>
            <span className="tnum">{number}</span>
          </Link>
        )}
      </td>
      <td>
        <StatusText status={outcomeWords(call.outcome)} />
        {problem === undefined ? null : (
          <div role="alert" className={css.error}>
            {problem.message}
          </div>
        )}
      </td>
      <td className={css.act}>
        {failedCall(call) && call.instanceId !== undefined && props.newest ? (
          <Button
            label="Send again"
            size="sm"
            isLoading={running}
            onClick={() => void send()}
            {...{ 'data-send-again': '' }}
          />
        ) : null}
      </td>
    </tr>
  )
}
