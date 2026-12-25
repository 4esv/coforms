// A decision that the server refused, or did not answer, is not the end of it
// (A4, AS-7, RT-4). Somebody may have been faster, the first try may have
// arrived, or only the version changed. So the page reads the request again
// before it says anything: the act stands, it goes out once more against the new
// state, or it is over. The engine decides each time (A9, I1, I5).

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type InstanceView,
  readInstance,
  readInstanceTimeline,
  type TimelineEntry,
} from '../../../client/client.js'
import type { RequestReads } from '../../data/request.js'
import { isMine } from '../../lib/away.js'
import { Problem } from '../../lib/errors.js'
import { type Act, INTENT, type Intent, useIntent } from '../../lib/intents.js'
import { useSession } from '../../lib/session.js'
import { returns } from '../../lib/words.js'
import { standsFrom } from './decided.js'

const DECIDES: ReadonlySet<string> = new Set([INTENT.decided, INTENT.completed, INTENT.sentBack])

/** What the reader chose, in the words of the page after it. */
export interface Choice {
  readonly step: string
  readonly outcome: string
  /** The part of the step that it was for (WF-6). */
  readonly part?: string | undefined
}
interface Attempt extends Choice {
  /** The newest event before it. */
  readonly since: number
}

const choiceOf = (step: string, intent: Intent): Choice => ({
  step,
  outcome:
    intent.type === INTENT.sentBack ? 'send_back' : String(intent.payload.outcome ?? 'complete'),
  ...(typeof intent.payload.part === 'string' ? { part: intent.payload.part } : {}),
})

/** The same intents against the request as it is now, or undefined when they fit no more. */
function renewed(
  intents: readonly Intent[],
  before: InstanceView,
  now: InstanceView,
  me: string
): readonly Intent[] | undefined {
  // Other answers than the reader saw need another look.
  if (JSON.stringify(before.values) !== JSON.stringify(now.values)) return undefined
  const [last] = intents.slice(-1)
  if (last === undefined) return undefined
  const at = (version: number): Intent => ({ ...last, payload: { ...last.payload, version } })
  if (now.canDecide || isMine(now, now.status.holder, me)) return [at(now.version)]
  if (now.status.holder !== undefined || last.type === INTENT.decided) return undefined
  const claim = { type: INTENT.claimed, payload: { expectedVersion: now.version } }
  return [claim, at(now.version + 1)]
}

export interface SettledAct extends Act {
  /** The step on which the server had another decision before the one of the reader. */
  readonly tooLate: string | undefined
}

export function useSettledAct(
  view: InstanceView,
  reads: RequestReads,
  nameOf: (id: string) => string,
  /** A decision that got no answer turned out to stand. */
  onStands: (choice: Choice) => void
): SettledAct {
  const { me } = useSession()
  const posted = useIntent(view.instanceId)
  const [settling, setSettling] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const [tooLate, setTooLate] = useState<string | undefined>(undefined)
  const [open, setOpen] = useState<Attempt | undefined>(undefined)
  const id = view.instanceId

  const read = useCallback(async () => {
    const [now, timeline] = await Promise.all([
      readInstance(id).catch(() => undefined),
      readInstanceTimeline(id).catch((): readonly TimelineEntry[] => []),
    ])
    return now === undefined ? undefined : { now, timeline }
  }, [id])
  const reload = useCallback(
    () => Promise.all([reads.view.reload(), reads.timeline.reload()]),
    [reads.view.reload, reads.timeline.reload]
  )

  /** Why a decision did not stand, once the request was read again. */
  const settle = async (
    refused: Problem,
    attempt: Attempt,
    intents: readonly Intent[],
    again: boolean
  ): Promise<Problem | undefined> => {
    if (Object.keys(refused.fields).length > 0) return refused
    if (!['conflict', 'refused', 'offline', 'no-access'].includes(refused.kind)) return refused
    const found = await read()
    if (found === undefined) {
      if (refused.kind === 'offline') setOpen(attempt)
      return refused
    }
    const { now, timeline } = found
    if (standsFrom(now, timeline, me.id, attempt.step, attempt.since, attempt.part)) {
      return undefined
    }
    if (now.status.currentStep !== attempt.step || now.status.state === 'done') {
      setTooLate(attempt.step)
      await reload()
      return new Problem('conflict', 'Somebody else decided this before you.')
    }
    const next = again ? renewed(intents, view, now, me.id) : undefined
    if (next !== undefined && refused.kind !== 'no-access') {
      const second = await posted.act(...next)
      return second === undefined ? undefined : settle(second, attempt, intents, false)
    }
    await reload()
    const { holder } = now.status
    if (holder !== undefined && !isMine(now, holder, me.id)) {
      return new Problem('conflict', `${nameOf(holder)} claimed this request a moment ago.`)
    }
    return /stale|expected version/i.test(refused.message)
      ? new Problem(
          'conflict',
          'This request changed while you had it open. What you typed is kept. Check it, then decide.'
        )
      : refused
  }

  const act: Act['act'] = async (...intents) => {
    const last = intents.at(-1)
    setProblem(undefined)
    setOpen(undefined)
    setSettling(true)
    let refused = await posted.act(...intents)
    if (refused !== undefined && last !== undefined && DECIDES.has(last.type)) {
      const attempt: Attempt = {
        ...choiceOf(view.status.currentStep ?? '', last),
        since: Math.max(0, ...(reads.timeline.data ?? []).map((entry) => entry.seq)),
      }
      refused = await settle(refused, attempt, intents, true)
    }
    setSettling(false)
    setProblem(refused)
    return refused
  }

  // No answer came for a minute. Nothing is claimed until the server can say it.
  const stands = useRef(onStands)
  stands.current = onStands
  useEffect(() => {
    if (open === undefined) return
    let over = false
    const look = async (): Promise<void> => {
      const found = await read()
      if (found === undefined || over) return
      over = true
      setOpen(undefined)
      await reload()
      if (standsFrom(found.now, found.timeline, me.id, open.step, open.since, open.part)) {
        setProblem(undefined)
        stands.current(open)
      } else if (found.now.status.currentStep === open.step) {
        const what = returns(open.outcome) ? 'Return it' : 'Decide'
        setProblem(
          new Problem('conflict', `The connection was lost and nothing was sent. ${what} again.`)
        )
      } else setProblem(undefined)
    }
    const timer = setInterval(() => void look(), 4_000)
    window.addEventListener('online', look)
    return () => {
      over = true
      clearInterval(timer)
      window.removeEventListener('online', look)
    }
  }, [open, read, reload, me.id])

  return { act, acting: posted.acting || settling, problem, clear: posted.clear, tooLate }
}
