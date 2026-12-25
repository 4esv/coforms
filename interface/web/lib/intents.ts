// The writes of the interface. An intent names what a person chose; the engine
// decides whether it stands (ADR 0010, A9). `useIntent` posts one or several in
// order, shows that it runs, gives a refusal back as a Problem for the place
// where the person acted, and makes every read that shows the request stale.

import { useCallback, useState } from 'react'
import { appendOperation, type Operation } from '../../client/client.js'
import { deliver } from './deliver.js'
import { type Problem, problemOf } from './errors.js'
import { gather } from './gather.js'
import { invalidate } from './query.js'
import { useSession } from './session.js'
import { operationId, operationTime } from './sources.js'

/** The versioned types of the intents (schemas/events). */
export const INTENT = {
  started: 'instance.started@1',
  submitted: 'instance.submitted@1',
  draftEdited: 'draft.edited@1',
  claimed: 'step.claimed@1',
  decided: 'step.decided@1',
  completed: 'step.completed@1',
  sentBack: 'step.sent-back@1',
  takenOver: 'step.taken-over@1',
  released: 'task.released@1',
  reassigned: 'task.reassigned@1',
  withdrawn: 'instance.withdrawn@1',
  cancelled: 'instance.cancelled@1',
  reopened: 'instance.undone@1',
  undone: 'event.undone@1',
  commented: 'comment.added@1',
  corrected: 'comment.corrected@1',
  setAside: 'task.prepared-dismissed@1',
} as const

export interface Intent {
  readonly type: string
  readonly payload: Readonly<Record<string, unknown>>
}

export interface Act {
  /** Post intents in order. Answers undefined when all stand, else why the first refused did not. */
  readonly act: (...intents: readonly Intent[]) => Promise<Problem | undefined>
  readonly acting: boolean
  readonly problem: Problem | undefined
  readonly clear: () => void
}

/** Post intents about one request. */
export function useIntent(instanceId: string): Act {
  const { me } = useSession()
  const [acting, setActing] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const act = useCallback(
    async (...intents: readonly Intent[]) => {
      setActing(true)
      setProblem(undefined)
      let refused: Problem | undefined
      const release = changes.hold()
      try {
        for (const { type, payload } of intents) {
          const operation: Operation = {
            id: operationId(),
            type,
            at: operationTime(),
            actor: me.id,
            payload: { instanceId, ...payload },
          }
          await deliver(() => appendOperation(operation))
        }
      } catch (error: unknown) {
        refused = problemOf(error)
        setProblem(refused)
      }
      setActing(false)
      // The caller goes first: what it reads of the result does not wait behind the lists.
      setTimeout(() => {
        changedRequest()
        release()
      })
      return refused
    },
    [instanceId, me.id]
  )
  const clear = useCallback(() => setProblem(undefined), [])
  return { act, acting, problem, clear }
}

/** Every read that shows requests is stale: after an intent, and when the server says so. */
export const changedRequest = (): void => changes.call()

const changes = gather(() => {
  for (const part of ['request', 'requests', 'inbox', 'notifications']) invalidate(part)
}, 250)
