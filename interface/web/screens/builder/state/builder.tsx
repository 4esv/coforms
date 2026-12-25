// The state of the builder in React: a provider that opens the form, and the
// hook that every tab reads it with.

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { openRealtime, type Pointer } from '../../../../app/realtime.js'
import { type Problem, problemOf } from '../../../lib/errors.js'
import { setLiveMode } from '../../../lib/live.js'
import { usePeople, useSession } from '../../../lib/session.js'
import { type Builder, type BuilderStore, mayOf, openBuilder } from './store.js'

export type { Builder, Choice, Directory, May, SaveInfo } from './store.js'

/** Exported for the tests that render a part of the builder without a server. */
export const Store = createContext<BuilderStore | undefined>(undefined)

function useStore(): BuilderStore {
  const store = useContext(Store)
  if (store === undefined) throw new Error('useBuilder outside the builder')
  return store
}

/** The open form: what it holds, and what one can do with it. */
export function useBuilder(): Builder {
  const store = useStore()
  return useSyncExternalStore(store.subscribe, store.get)
}

/** The pointers of the other people, as they move. */
export function usePointers(listener: (pointer: Pointer) => void): void {
  const store = useStore()
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => store.onPointer((pointer) => latest.current(pointer)), [store])
}

/** Open a form for the parts inside, and close it with them. */
export function BuilderProvider(props: {
  readonly slug: string
  readonly waiting: ReactNode
  readonly failed: (problem: Problem, again: () => void) => ReactNode
  readonly children: ReactNode
}): ReactNode {
  const { slug } = props
  const { me, session } = useSession()
  const { people } = usePeople()
  const known = useRef(people)
  known.current = people
  const [store, setStore] = useState<BuilderStore | undefined>(undefined)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const [turn, setTurn] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `turn` opens it again
  useEffect(() => {
    const channel = Symbol(slug)
    let left = false
    let opened: BuilderStore | undefined
    openBuilder({
      slug,
      me: me.id,
      may: mayOf(session.grants, slug),
      people: known.current,
      connect: openRealtime,
      onMode: (next) => setLiveMode(channel, next),
    }).then(
      (next) => {
        opened = next
        if (left) next.close()
        else setStore(next)
      },
      (error: unknown) => {
        if (!left) setProblem(problemOf(error))
      }
    )
    return () => {
      left = true
      opened?.close()
      setLiveMode(channel, 'none')
      setStore(undefined)
      setProblem(undefined)
    }
  }, [slug, me.id, session, turn])
  if (store !== undefined) return <Store value={store}>{props.children}</Store>
  if (problem === undefined) return props.waiting
  return props.failed(problem, () => setTurn((held) => held + 1))
}
