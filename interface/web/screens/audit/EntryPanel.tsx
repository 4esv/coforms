// One entry of the audit log: the sentence, the facts, both sides of a change,
// and the event as the log holds it for whoever needs the record itself.

import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Link } from '@astryxdesign/core/Link'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { type ReactNode, useState } from 'react'
import { type AuditEntry, readLog } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { useQuery } from '../../lib/query.js'
import { humanize, logTime, preparedWords, zoneName } from '../../lib/words.js'
import { CodeView } from '../../ui/code.js'
import { InsetFrame } from '../../ui/inset.js'
import { TextSkeleton } from '../../ui/page.js'
import { Person } from '../../ui/status.js'
import css from './audit.module.css'
import { type Difference, differencesOf, type Names, type ObjectPage, objectOf } from './words.js'

/** The page of the thing that an entry is about. */
export function addressOf(page: ObjectPage): string {
  const pages: Readonly<Record<ObjectPage['to'], string>> = {
    request: to.request(page.id),
    form: to.versions(page.id),
    groups: to.groups(),
    connection: to.connections(page.id),
    person: to.people(page.id),
    agents: to.agents(),
  }
  return pages[page.to]
}

export function ObjectLink(props: {
  readonly entry: AuditEntry
  readonly names: Names
}): ReactNode {
  const object = objectOf(props.entry, props.names)
  return object.page === undefined ? (
    <span className="truncate">{object.label}</span>
  ) : (
    <Link href={addressOf(object.page)}>{object.label}</Link>
  )
}

export function Actor({ entry }: { readonly entry: AuditEntry }): ReactNode {
  const { actor } = entry
  if (actor === undefined) return <span className={css.quiet}>System</span>
  const named = actor.displayName !== actor.id
  const person = <Person id={actor.id} name={named ? actor.displayName : 'Unknown person'} />
  const { agent, standsFor } = entry
  if (agent === undefined && standsFor === undefined) return person
  return (
    <span className={css.acting} data-through={agent?.id}>
      {person}
      {/* AS-8: the stand-in acted, and it counts as the decision of the person. */}
      {standsFor === undefined ? null : (
        <span className={css.quiet}>{`for ${standsFor.displayName}`}</span>
      )}
      {agent === undefined ? null : <span className={css.quiet}>{`through ${agent.name}`}</span>}
    </span>
  )
}

export function EntryPanel(props: {
  readonly entry: AuditEntry
  readonly names: Names
  /** The claim that this decision made by itself. */
  readonly claimed: AuditEntry | undefined
  /** The form of a grant, when the entry does not name it. */
  readonly form?: string | undefined
  /** Show every entry about the same thing. */
  readonly onObject: (id: string) => void
  readonly onPerson: (id: string) => void
  readonly onAgent: (id: string) => void
}): ReactNode {
  const { entry, names, form } = props
  const object = objectOf(entry, names)
  const differences = differencesOf(entry, names)
  return (
    <div className={css.panel} data-entry={entry.seq}>
      <MetadataList columns="single" label={{ position: 'start', width: 96 }}>
        <MetadataListItem label="Time">
          <span className="tnum">{`${logTime(entry.at, Date.now())} ${zoneName(entry.at)}`}</span>
        </MetadataListItem>
        <MetadataListItem label="Done by">
          <Actor entry={entry} />
        </MetadataListItem>
        {entry.prepared?.agent === undefined ? null : (
          <MetadataListItem label="Prepared">
            {preparedWords(entry.prepared, entry.actor?.displayName ?? 'the person')}
          </MetadataListItem>
        )}
        <MetadataListItem label={object.kind}>
          <ObjectLink entry={entry} names={names} />
        </MetadataListItem>
        {form === undefined ? null : (
          <MetadataListItem label="Form">
            <Link href={to.versions(form)}>{names[form] ?? humanize(form)}</Link>
          </MetadataListItem>
        )}
        {entry.step === undefined ? null : (
          <MetadataListItem label="Step">
            {entry.stepLabel ?? humanize(entry.step)}
            {entry.partLabel === undefined ? null : `: ${entry.partLabel}`}
          </MetadataListItem>
        )}
        {props.claimed === undefined ? null : (
          <MetadataListItem label="Claimed">
            {`With the decision (event ${props.claimed.seq.toLocaleString()})`}
          </MetadataListItem>
        )}
        <MetadataListItem label="Sequence">
          <span className="tnum">{entry.seq.toLocaleString()}</span>
        </MetadataListItem>
      </MetadataList>
      {(entry.comment ?? entry.reason) === undefined ? null : (
        <section>
          <h3>{entry.comment === undefined ? 'Reason' : 'Comment'}</h3>
          <p className={css.quote}>{entry.comment ?? entry.reason}</p>
        </section>
      )}
      {differences.length === 0 ? null : <Differences differences={differences} />}
      <div className={css.also}>
        <Button
          label={`All events of ${object.label}`}
          size="sm"
          onClick={() => props.onObject(entry.target.id)}
        />
        {entry.actor === undefined ? null : (
          <Button
            label={`All events by ${entry.actor.displayName}`}
            size="sm"
            onClick={() => props.onPerson(entry.actor?.id ?? '')}
          />
        )}
        {entry.agent === undefined ? null : (
          <Button
            label={`All events of ${entry.agent.name}`}
            size="sm"
            onClick={() => props.onAgent(entry.agent?.id ?? '')}
          />
        )}
      </div>
      <RawEvent key={entry.seq} entry={entry} />
    </div>
  )
}

/** Before and after, one row for each thing that changed. */
function Differences({ differences }: { readonly differences: readonly Difference[] }): ReactNode {
  const sided = differences.filter((one) => one.before.length + one.after.length > 0)
  const said = differences.filter((one) => one.before.length + one.after.length === 0)
  return (
    <section data-changes={differences.length}>
      <h3>{`Changes (${differences.length})`}</h3>
      {sided.length === 0 ? null : (
        <InsetFrame lines>
          <table className={css.changes}>
            <thead>
              <tr>
                <th scope="col">Before</th>
                <th scope="col">After</th>
              </tr>
            </thead>
            {sided.map((one, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two changes can have one title
              <tbody key={index}>
                <tr>
                  <th scope="rowgroup" colSpan={2}>
                    {one.title}
                  </th>
                </tr>
                <tr>
                  <td>
                    <Lines lines={one.before} />
                  </td>
                  <td data-after="">
                    <Lines lines={one.after} />
                  </td>
                </tr>
              </tbody>
            ))}
          </table>
        </InsetFrame>
      )}
      {said.length === 0 ? null : (
        <ul className={css.said}>
          {said.map((one, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two changes can have one title
            <li key={index}>{one.title}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Lines({ lines }: { readonly lines: readonly string[] }): ReactNode {
  if (lines.length === 0) return <span className={css.quiet}>None</span>
  return lines.map((line) => <div key={line}>{line}</div>)
}

/** The event as the log keeps it. It is read when somebody opens it. */
function RawEvent({ entry }: { readonly entry: AuditEntry }): ReactNode {
  const [open, setOpen] = useState(false)
  // The log is read by request or by form. Of the others the audit record is the whole event.
  const [request, form] = [entry.target.type === 'request', entry.target.type === 'form']
  const raw = useQuery(
    open && (request || form) ? ['audit', 'raw', entry.seq] : null,
    async () =>
      (
        await readLog(
          request ? entry.target.id : undefined,
          undefined,
          entry.seq - 1,
          form ? entry.target.id : undefined
        )
      ).find((event) => event.seq === entry.seq) ?? entry,
    { staleMs: 600_000 }
  )
  const shown = request || form ? raw.data : entry
  return (
    <Collapsible trigger="Raw event" isOpen={open} onOpenChange={setOpen}>
      {!open ? null : raw.problem !== undefined ? (
        <p className={css.quiet}>{raw.problem.message}</p>
      ) : shown === undefined ? (
        <TextSkeleton lines={4} />
      ) : (
        <CodeView title="The change as it is stored" code={JSON.stringify(shown, null, 2)} />
      )}
    </Collapsible>
  )
}
