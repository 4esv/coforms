// What a person did, and what others changed about a person, a team or a role:
// the audit log for one of them, in pages.

import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useState } from 'react'
import { type AuditEntry, readAudit } from '../../../client/client.js'
import { type Directory, principalOf, scopeWords, teamWords } from '../../data/access.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { useQuery } from '../../lib/query.js'
import { humanize, outcomePast, throughActs } from '../../lib/words.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../ui/page.js'
import { Timeline, type TimelineItem } from '../../ui/timeline.js'
import { hrefOf } from './parts.js'
import css from './people.module.css'

function TargetLink(props: {
  readonly entry: AuditEntry
  readonly directory: Directory
}): ReactNode {
  const { type, id, label } = props.entry.target
  if (props.entry.type.startsWith('config.grant.')) {
    const principal = principalOf(id, props.directory)
    if (principal.name.startsWith('Unknown ')) return label
    return <Link href={hrefOf(principal)}>{principal.name}</Link>
  }
  if (type === 'request') return <Link href={to.request(label)}>{label}</Link>
  if (type === 'form') return <Link href={to.form(id)}>{label}</Link>
  if (type === 'person') return <Link href={to.people(id)}>{label}</Link>
  if (type === 'team') return <Link href={to.groups(id)}>{teamWords(label)}</Link>
  return label
}

const list = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : []

/** What changed, in words: the members of a team, the rights of a grant. */
function changeOf(entry: AuditEntry, directory: Directory): string | undefined {
  const [before, after] = [list(entry.before), list(entry.after)]
  const [more, less] = [
    after.filter((value) => !before.includes(value)),
    before.filter((value) => !after.includes(value)),
  ]
  const changed = more.length > 0 ? more : less
  if (changed.length === 0) return undefined
  if (entry.type.startsWith('config.team.')) {
    return changed.map((member) => principalOf(member, directory).name).join(', ')
  }
  if (entry.type.startsWith('config.grant.')) return changed.map(scopeWords).join('; ')
  return undefined
}

/** One event as the rest of a sentence that begins with a name. */
function wordsOf(entry: AuditEntry, directory: Directory): ReactNode {
  const at = entry.step === undefined ? '' : ` at ${entry.stepLabel ?? humanize(entry.step)}`
  const target = <TargetLink entry={entry} directory={directory} />
  const change = changeOf(entry, directory)
  const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)
  if (entry.outcome !== undefined) {
    return (
      <>
        {`${lower(outcomePast(entry.outcome, entry.outcomeLabel))} `}
        {target}
        {at}
      </>
    )
  }
  if (change !== undefined && entry.type.startsWith('config.team.')) {
    const added = list(entry.after).length > list(entry.before).length
    return (
      <>
        {`${added ? 'added' : 'removed'} ${change} ${added ? 'to' : 'from'} the team `}
        {target}
      </>
    )
  }
  const action = lower(entry.action)
    .replace(/^took a task$/, 'claimed a request')
    .replace(/^commented$/, 'commented on a request')
    .replace(/^created a team$/, 'created the team a team')
  const named = /^(.*?) an? (?:request|form|team|person|task|comment)\b(.*)$/.exec(action)
  if (named !== null) {
    return (
      <>
        {`${named[1]} `}
        {target}
        {named[2]}
        {at}
      </>
    )
  }
  return (
    <>
      {`${action}${entry.type.startsWith('config.grant.') ? (entry.action.startsWith('Revoked') ? ' of ' : ' to ') : ': '}`}
      {target}
      {at}
    </>
  )
}

const PAGE = 50

export function History(props: {
  /** What the log is asked for: what somebody did, or what was done to somebody. */
  readonly actor?: string
  readonly target?: string
  readonly type?: string
  readonly directory: Directory
  readonly empty: string
}): ReactNode {
  const { actor, target, type, directory } = props
  const read = (before?: number) =>
    readAudit(actor, type, undefined, target, undefined, undefined, undefined, before, PAGE)
  const first = useQuery(['audit', 'of', actor, target, type], () => read())
  const [older, setOlder] = useState<{
    readonly items: readonly AuditEntry[]
    readonly next: number | undefined
  }>({ items: [], next: undefined })
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  if (first.problem !== undefined && first.data === undefined) {
    return (
      <ErrorState
        problem={first.problem}
        what="The history"
        onRetry={() => void first.reload()}
        compact
      />
    )
  }
  if (first.data === undefined) return <TextSkeleton lines={6} />
  if (first.data.items.length === 0) return <EmptyState title={props.empty} compact />
  const next = older.items.length === 0 ? first.data.nextBefore : older.next
  const known = new Set(first.data.items.map((entry) => entry.seq))
  const items = [...first.data.items, ...older.items.filter((entry) => !known.has(entry.seq))]
  return (
    <>
      <Timeline
        items={items.map(
          (entry): TimelineItem => ({
            key: entry.seq,
            at: entry.at,
            who: throughActs(entry.actor?.displayName ?? 'CoForms', entry.agent),
            what: wordsOf(entry, directory),
            type: entry.type,
            quote: entry.reason ?? entry.comment,
            more:
              entry.type.startsWith('config.grant.') && changeOf(entry, directory) !== undefined ? (
                <p className={css.quiet}>{changeOf(entry, directory)}</p>
              ) : undefined,
          })
        )}
      />
      {problem === undefined ? null : <ErrorState problem={problem} what="The rest" compact />}
      {next === undefined ? null : (
        <div className={css.more}>
          <Button
            label="Show earlier"
            size="sm"
            clickAction={async () => {
              try {
                const page = await read(next)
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
    </>
  )
}
