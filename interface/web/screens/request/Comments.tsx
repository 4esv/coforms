// What people say about a request (VT-8, ADR 0019). The server decides who
// reads what and whom a comment may name; a comment that did not arrive stays
// in the box with the reason (A4, I16).

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { mentionAt, namedIn, newOnes, peopleMatching, threadsOf } from '../../../app/comments.js'
import type { Conversation, InstanceComment, InstanceReader } from '../../../client/client.js'
import { markSeen, useReaders } from '../../data/request.js'
import { INTENT, useIntent } from '../../lib/intents.js'
import type { Query } from '../../lib/query.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { exactTime, humanize } from '../../lib/words.js'
import { LockIcon } from '../../ui/icons.js'
import { ErrorState, TextSkeleton } from '../../ui/page.js'
import { Face, Person, useNow, When } from '../../ui/status.js'
import css from './request.module.css'
import { mentionNews } from './sentences.js'

export function Comments(props: {
  readonly instanceId: string
  readonly comments: Query<Conversation>
  readonly labelOf: (field: string) => string
  /** Show and write only what is said about this answer. */
  readonly about: string | undefined
  readonly onAbout: (field: string | undefined) => void
}): ReactNode {
  const { instanceId, comments, about, labelOf } = props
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
  const all = threadsOf(talk.comments)
  const threads =
    about === undefined ? all : all.filter((thread) => thread.first.about?.field === about)
  return (
    <div className={css.comments} data-comments="">
      {about === undefined ? null : (
        <div className={css.aboutHead} data-about={about}>
          <span>
            Comments on <strong>{labelOf(about)}</strong>
          </span>
          <Button
            label="Show all"
            size="sm"
            variant="ghost"
            onClick={() => {
              setReplyTo(undefined)
              props.onAbout(undefined)
            }}
          />
        </div>
      )}
      <div className={css.threads}>
        {threads.length === 0 ? (
          <p className={css.quiet}>
            {about === undefined ? 'No comments' : 'No comments on this answer'}
          </p>
        ) : (
          threads.map((thread) => (
            <article key={thread.first.id} className={css.thread}>
              {[thread.first, ...thread.answers].map((comment) => (
                <Comment
                  key={comment.id}
                  instanceId={instanceId}
                  comment={comment}
                  names={talk.names}
                  fresh={fresh.current?.has(comment.id) === true}
                  labelOf={labelOf}
                  onAbout={about === undefined ? props.onAbout : undefined}
                  {...(comment === thread.first ? { onReply: () => setReplyTo(comment) } : {})}
                />
              ))}
            </article>
          ))
        )}
      </div>
      <Composer
        instanceId={instanceId}
        restrict={talk.restrict}
        about={about}
        replyTo={replyTo}
        onReplied={() => setReplyTo(undefined)}
      />
    </div>
  )
}

function Comment(props: {
  readonly instanceId: string
  readonly comment: InstanceComment
  readonly names: Readonly<Record<string, string>>
  readonly fresh: boolean
  readonly labelOf: (field: string) => string
  readonly onAbout: ((field: string) => void) | undefined
  readonly onReply?: () => void
}): ReactNode {
  const { comment } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const { act, acting, problem, clear } = useIntent(props.instanceId)
  const [text, setText] = useState<string | undefined>(undefined)
  const [first, setFirst] = useState(false)
  const again = useRef<HTMLDivElement>(null)
  const name = nameOf(comment.actor, props.names)
  const field = comment.about?.field
  const about = field ?? comment.about?.step
  const mayCorrect =
    comment.actor === me.id && comment.correctUntil !== undefined && comment.correctUntil > now
  const done = (): void => {
    setText(undefined)
    requestAnimationFrame(() => again.current?.querySelector('button')?.focus())
  }
  const correct = async (): Promise<void> => {
    const words = (text ?? '').trim()
    if (words === '' || words === comment.text) return done()
    const refused = await act({
      type: INTENT.corrected,
      payload: { corrects: comment.id, text: words },
    })
    if (refused === undefined) done()
  }
  return (
    <div
      className={css.comment}
      data-comment={comment.id}
      data-answer={comment.replyTo === undefined ? undefined : ''}
      data-private={comment.audience === 'deciders' ? '' : undefined}
    >
      <Face name={name} size={24} />
      <div>
        <p className={css.commentHead}>
          <strong>
            <Person id={comment.actor} name={name} bare />
          </strong>
          {comment.agent === undefined ? null : (
            <span data-through={comment.agent.id}>{`through ${comment.agent.name}`}</span>
          )}
          <When at={comment.at} />
          {props.fresh ? <span className={css.new}>New</span> : null}
        </p>
        {comment.audience === 'deciders' ? (
          <p className={css.private}>
            <Icon icon={LockIcon} size="xsm" color="inherit" />
            Only people who handle this request
          </p>
        ) : null}
        {about === undefined || props.onAbout === undefined ? null : field === undefined ? (
          <p className={css.about}>{`On ${humanize(about)}`}</p>
        ) : (
          <button type="button" className={css.aboutLink} onClick={() => props.onAbout?.(field)}>
            {`On ${props.labelOf(field)}`}
          </button>
        )}
        {text === undefined ? (
          <p className={css.commentText}>
            <Mentions
              text={comment.text}
              names={comment.mentions.map((id) => nameOf(id, props.names))}
            />
          </p>
        ) : (
          <form
            className={css.correct}
            onSubmit={(event) => {
              event.preventDefault()
              void correct()
            }}
          >
            <TextArea
              label="Edit the comment"
              isLabelHidden
              rows={3}
              value={text}
              hasAutoFocus
              onChange={(next) => {
                setText(next)
                clear()
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  done()
                } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  void correct()
                }
              }}
              data-correct-text=""
            />
            {problem === undefined ? null : (
              <p role="alert" className={css.failed}>
                {problem.message}
              </p>
            )}
            <span className={css.commentActs}>
              <Button label="Cancel" size="sm" onClick={done} />
              <Button
                label="Save"
                type="submit"
                size="sm"
                variant="primary"
                isLoading={acting}
                isDisabled={text.trim() === ''}
              />
            </span>
          </form>
        )}
        {comment.correctedAt === undefined ? null : (
          <div className={css.edited} data-corrected="">
            <span>{`Edited ${exactTime(comment.correctedAt)}`}</span>
            <button type="button" onClick={() => setFirst(!first)} aria-expanded={first}>
              {first ? 'Hide the first text' : 'Show the first text'}
            </button>
            {first ? <blockquote>{comment.original}</blockquote> : null}
          </div>
        )}
        {text !== undefined || (props.onReply === undefined && !mayCorrect) ? null : (
          <div className={css.commentActs} ref={again}>
            {props.onReply === undefined ? null : (
              <Button label="Reply" size="sm" variant="ghost" onClick={props.onReply} />
            )}
            {mayCorrect ? (
              <Button
                label="Edit"
                size="sm"
                variant="ghost"
                tooltip={`Until ${exactTime(comment.correctUntil ?? 0)}`}
                data-correct={comment.id}
                onClick={() => setText(comment.text)}
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}

/** The text with the people it names standing out. */
function Mentions(props: { readonly text: string; readonly names: readonly string[] }): ReactNode {
  const wanted = props.names.filter((name) => name !== '').map((name) => `@${name}`)
  if (wanted.length === 0) return props.text
  const parts: ReactNode[] = []
  let rest = props.text
  while (rest !== '') {
    const next = wanted
      .map((name) => ({ name, at: rest.indexOf(name) }))
      .filter((found) => found.at !== -1)
      .sort((a, b) => a.at - b.at)[0]
    if (next === undefined) break
    parts.push(
      rest.slice(0, next.at),
      <span key={parts.length} className={css.mention}>
        {next.name}
      </span>
    )
    rest = rest.slice(next.at + next.name.length)
  }
  return [...parts, rest]
}

const PLACES = [
  { value: 'everyone', label: 'Everyone on this request' },
  { value: 'deciders', label: 'Only people who handle it' },
]

function Composer(props: {
  readonly instanceId: string
  readonly restrict: boolean
  readonly about: string | undefined
  readonly replyTo: InstanceComment | undefined
  readonly onReplied: () => void
}): ReactNode {
  const { instanceId, replyTo, about } = props
  const { act, acting, problem, clear } = useIntent(instanceId)
  const { nameOf } = usePeople()
  const [text, setText] = useState('')
  const [audience, setAudience] = useState('everyone')
  const [caret, setCaret] = useState(0)
  const [writing, setWriting] = useState(false)
  const [picked, setPicked] = useState(0)
  const box = useRef<HTMLTextAreaElement>(null)
  const readers = useReaders(instanceId, writing)
  useShortcut({ keys: 'c', label: 'Write a comment' }, () => box.current?.focus())
  useEffect(() => {
    if (replyTo !== undefined || about !== undefined) box.current?.focus()
  }, [replyTo, about])
  const mention = mentionAt(text, caret)
  const found = useMemo(
    () => (mention === undefined ? [] : peopleMatching(readers, mention.query).slice(0, 6)),
    [mention, readers]
  )
  const at = Math.min(picked, Math.max(0, found.length - 1))
  const pick = (person: InstanceReader | undefined): void => {
    if (mention === undefined || person === undefined) return
    const next = mention.from + person.displayName.length + 2
    // At once, so the next key that somebody types lands after the name.
    flushSync(() => {
      setText(`${text.slice(0, mention.from)}@${person.displayName} ${text.slice(caret)}`)
      setCaret(next)
      setPicked(0)
    })
    box.current?.focus()
    box.current?.setSelectionRange(next, next)
  }
  const send = async (): Promise<void> => {
    const words = text.trim()
    if (words === '' || acting) return
    const refused = await act({
      type: INTENT.commented,
      payload: {
        text: words,
        audience: replyTo?.audience ?? audience,
        mentions: namedIn(words, readers).map((person) => person.id),
        ...(replyTo === undefined
          ? about === undefined
            ? {}
            : { about: { field: about } }
          : { replyTo: replyTo.id }),
      },
    })
    if (refused !== undefined) return
    setText('')
    setCaret(0)
    props.onReplied()
    box.current?.focus()
  }
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void send()
      return
    }
    if (found.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setPicked((at + step + found.length) % found.length)
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      pick(found[at])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setCaret(0)
    }
  }
  const label = replyTo === undefined ? 'Write a comment' : 'Write a reply'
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
          <span className="truncate">{`Reply to ${nameOf(replyTo.actor)}`}</span>
          <IconButton
            label="Do not reply"
            size="sm"
            variant="ghost"
            icon={<Icon icon="close" size="xsm" />}
            onClick={props.onReplied}
          />
        </p>
      )}
      <span className="sr-only" role="status">
        {mentionNews(found, at)}
      </span>
      {found.length === 0 || mention === undefined ? null : (
        <div
          className={css.mentions}
          id="mention-people"
          role="listbox"
          aria-label="People to name"
        >
          {found.map((person, index) => (
            <div
              key={person.id}
              id={`mention-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === at}
              data-mention={person.id}
              onPointerDown={(event) => {
                event.preventDefault()
                pick(person)
              }}
            >
              <Person id={person.id} name={person.displayName} />
              {person.decides ? <span className={css.quiet}>Handles it</span> : null}
            </div>
          ))}
        </div>
      )}
      <TextArea
        ref={box}
        label={label}
        isLabelHidden
        placeholder={`${label}. @ names a person.`}
        rows={2}
        value={text}
        maxLength={4000}
        onFocus={() => setWriting(true)}
        onSelect={() => setCaret(box.current?.selectionStart ?? 0)}
        onChange={(next, event) => {
          setText(next)
          setCaret(event.target.selectionStart ?? next.length)
          setPicked(0)
          clear()
        }}
        onKeyDown={keys}
        data-comment-text=""
      />
      {problem === undefined ? null : (
        <p role="alert" className={css.failed}>
          {problem.message}
        </p>
      )}
      <div className={css.composerEnd}>
        {replyTo !== undefined ? (
          replyTo.audience === 'deciders' ? (
            <span className={css.quiet}>Only people who handle it</span>
          ) : null
        ) : props.restrict ? (
          <Selector
            label="Visible to"
            isLabelHidden
            size="sm"
            variant="ghost"
            value={audience}
            onChange={(value) => setAudience(value ?? 'everyone')}
            options={PLACES}
            data-comment-audience=""
          />
        ) : null}
        <Button
          type="submit"
          size="sm"
          label={replyTo === undefined ? 'Comment' : 'Reply'}
          isLoading={acting}
          isDisabled={text.trim() === ''}
          data-comment-send=""
        />
      </div>
    </form>
  )
}
