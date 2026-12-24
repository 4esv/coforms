// Where the interface gets a time and a new id (I6). A person's browser uses
// its own; the harness sets `__coformsSources` before the page starts, so a
// run of a golden path makes the operations that the engine predicts.

interface Sources {
  /** The time of an operation; each call is the next one. */
  readonly clock: () => number
  /** The time that a page shows and compares with. */
  readonly now: () => number
  readonly ids: () => string
  readonly instanceIds?: () => string
}

const given = (globalThis as { __coformsSources?: Sources }).__coformsSources

/** The time of an operation that starts now. */
export const operationTime = (): number => given?.clock() ?? Date.now()
/** The time to show and to compare with. */
export const currentTime = (): number => given?.now() ?? Date.now()
/** The id of a new operation (I1). */
export const operationId = (): string => given?.ids() ?? crypto.randomUUID()
/** The id of a new request. */
export const instanceId = (): string => given?.instanceIds?.() ?? crypto.randomUUID()
