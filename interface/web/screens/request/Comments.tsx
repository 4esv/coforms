// What people say about a request (VT-8, ADR 0019). The server decides who
// reads what and whom a comment may name; a comment that did not arrive stays
// in the box with the reason (A4, I16).

import { Avatar } from '@astryxdesign/core/Avatar'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { mentionAt, namedIn, newOnes, peopleMatching, threadsOf } from '../../../app/comments.js'
import type { Conversation, InstanceComment } from '../../../client/client.js'
import { markSeen, useReaders } from '../../data/request.js'
import { INTENT, useIntent } from '../../lib/intents.js'
import type { Query } from '../../lib/query.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { humanize } from '../../lib/words.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../ui/page.js'
import { Person, When } from '../../ui/status.js'
import css from './request.module.css'

export function Comments(props: {
  readonly instanceId: string
  readonly comments: Query<Conversation>
  readonly labelOf: (field: string) => string
}): ReactNode {
  const { instanceId, comments } = props
  const { me } = useSession()
  const [replyTo, setReplyTo] = useState<InstanceComment | undefined>(undefined)
  const talk = comments.data
  const last = talk?.comments.at(-1)?.seq
  const fresh = useRef<ReadonlySet<string> | undefined>(undefined)
  if (talk !== undefined) fresh.current ??= newOnes(talk.comments, me.id, talk.unseen)
  useEffect(() => {
    if (last !== undefined) markSeen(instanceId, last)
  }, [instanceId, last])
  if (talk === undefined) {
    return comments.problem === undefined ? (
      <TextSkeleton lines={4} />
    ) : (
      <ErrorState problem={comments.problem} what="The comments" compact />
    )
  }
  const threads = threadsOf(talk.comments)
  return (
    <div className={css.comments} data-comments="">
      <div className={css.threads}>
        {threads.length === 0 ? (
          <EmptyState compact title="No comments" />
        ) : (
          threads.map((thread) => (
            <article key={thread.first.id} className={css.thread}>
              {[thread.first, ...thread.answers].map((comment) => (
                <Comment
                  key={comment.id}
                  comment={comment}
                  names={talk.names}
                  fresh={fresh.current?.has(comment.id) === true}
                  labelOf={props.labelOf}
                />
              ))}
              <span>
                <Button
                  label="Reply"
                  size="sm"
                  variant="ghost"
                  onClick={() => setReplyTo(thread.first)}
                />
              </span>
            </article>
          ))
        )}
      </div>
      <Composer
        instanceId={instanceId}
        restrict={talk.restrict}
        replyTo={replyTo}
        onReplied={() => setReplyTo(undefined)}
      />
    </div>
  )
}

function Comment(props: {
  readonly comment: InstanceComment
  readonly names: Readonly<Record<string, string>>
  readonly fresh: boolean
  readonly labelOf: (field: string) => string
}): ReactNode {
  const { comment } = props
  const { nameOf } = usePeople()
  const name = nameOf(comment.actor, props.names)
  const about = comment.about?.field ?? comment.about?.step
  return (
    <div
      className={css.comment}
      data-comment={comment.id}
      data-answer={comment.replyTo === undefined ? undefined : ''}
    >
      <Avatar name={name} size={24} tooltip={false} alt="" />
      <div>
        <p className={css.commentHead}>
          <strong>
            <Person id={comment.actor} name={name} bare />
          </strong>
          <When at={comment.at} />
          {comment.correctedAt === undefined ? null : <span title={comment.original}>Edited</span>}
          {comment.audience === 'deciders' ? <span>Only people who handle it</span> : null}
          {props.fresh ? <span className={css.new}>New</span> : null}
        </p>
        {about === undefined ? null : (
          <p className={css.about}>
            {`About ${comment.about?.field === undefined ? humanize(about) : props.labelOf(about)}`}
          </p>
        )}
        <p className={css.commentText}>{comment.text}</p>
      </div>
    </div>
  )
}

function Composer(props: {
  readonly instanceId: string
  readonly restrict: boolean
  readonly replyTo: InstanceComment | undefined
  readonly onReplied: () => void
}): ReactNode {
  const { instanceId, replyTo } = props
  const { act, acting, problem, clear } = useIntent(instanceId)
  const { nameOf } = usePeople()
  const [text, setText] = useState('')
  const [audience, setAudience] = useState('everyone')
  const [caret, setCaret] = useState(0)
  const [writing, setWriting] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const readers = useReaders(instanceId, writing)
  useShortcut({ keys: 'c', label: 'Write a comment' }, () => box.current?.focus())
  useEffect(() => {
    if (replyTo !== undefined) box.current?.focus()
  }, [replyTo])
  const mention = mentionAt(text, caret)
  const found = useMemo(
    () => (mention === undefined ? [] : peopleMatching(readers, mention.query).slice(0, 6)),
    [mention, readers]
  )
  const send = async (): Promise<void> => {
    const words = text.trim()
    if (words === '' || acting) return
    const refused = await act({
      type: INTENT.commented,
      payload: {
        text: words,
        audience: replyTo?.audience ?? audience,
        mentions: namedIn(words, readers).map((person) => person.id),
        ...(replyTo === undefined ? {} : { replyTo: replyTo.id }),
      },
    })
    if (refused !== undefined) return
    setText('')
    props.onReplied()
  }
  return (
    <form
      className={css.composer}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      {replyTo === undefined ? null : (
        <p className={css.replying}>
          {`Reply to ${nameOf(replyTo.actor)}`}
          <Button label="Cancel" size="sm" variant="ghost" onClick={props.onReplied} />
        </p>
      )}
      {found.length === 0 || mention === undefined ? null : (
        <ul className={css.mentions} aria-label="People to name">
          {found.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                onClick={() => {
                  const next = `${text.slice(0, mention.from)}@${person.displayName} ${text.slice(caret)}`
                  setText(next)
                  setCaret(mention.from + person.displayName.length + 2)
                  box.current?.focus()
                }}
              >
                <Person id={person.id} name={person.displayName} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <TextArea
        ref={box}
        label={replyTo === undefined ? 'Write a comment' : 'Write a reply'}
        isLabelHidden
        placeholder={replyTo === undefined ? 'Write a comment. @ names a person.' : 'Write a reply'}
        rows={2}
        value={text}
        onFocus={() => setWriting(true)}
        onChange={(next, event) => {
          setText(next)
          setCaret(event.target.selectionStart ?? next.length)
          clear()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void send()
          }
        }}
      />
      {problem === undefined ? null : (
        <div role="alert">
          <Banner status="error" title={problem.message} />
        </div>
      )}
      <div className={css.composerEnd}>
        {props.restrict && replyTo === undefined ? (
          <Selector
            label="Visible to"
            isLabelHidden
            size="sm"
            variant="ghost"
            value={audience}
            onChange={(value) => setAudience(value ?? 'everyone')}
            options={[
              { value: 'everyone', label: 'Everyone on this request' },
              { value: 'deciders', label: 'Only people who handle it' },
            ]}
          />
        ) : null}
        <Button
          type="submit"
          size="sm"
          label={replyTo === undefined ? 'Comment' : 'Reply'}
          isLoading={acting}
          isDisabled={text.trim() === ''}
        />
      </div>
    </form>
  )
}
