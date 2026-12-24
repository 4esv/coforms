// Issue #290: what the parts of the submission page share: the facts of one
// paint, and the one way to post what a person chose.

import type { InstanceView, MailRow, TimelineEntry, TrackerStep } from '../../client/client.js'
import type { FieldWords, RouteStep } from '../format.js'
import type { Row } from '../rows.js'
import type { PageContext } from '../shell.js'
import type { Person } from '../ui.js'

/** Everything one paint of the page reads. */
export interface Facts {
  readonly view: InstanceView
  readonly names: Readonly<Record<string, string>>
  readonly entries: readonly TimelineEntry[]
  /** Why the log is not readable, when it is not (I8). */
  readonly entriesRefused: string | undefined
  readonly mail: readonly MailRow[]
  readonly row: Row | undefined
  readonly people: readonly Person[]
  readonly route: readonly RouteStep[]
  readonly fields: FieldWords
}

export type Fail = (error: unknown) => void

/** One intent of the reader; the desk adds the instance, the id, the time and the actor. */
export interface Intent {
  readonly type: string
  readonly payload: Readonly<Record<string, unknown>>
}

/** What the open sheet holds that no server has yet: it outlives a paint (A4). */
export interface Work {
  readonly step: string
  readonly values: Readonly<Record<string, unknown>>
  readonly comment: string
  readonly refusal?: unknown
}

export interface Desk {
  readonly ctx: PageContext
  readonly slug: string
  readonly id: string
  /**
   * Post intents in order, then read again and say what happened (I5, S16).
   * True when the last one was taken; a refusal goes to `fail`, or, when it
   * names no field, the page reads again and says it.
   */
  readonly act: (options: {
    readonly intents: readonly Intent[]
    /** What happened, in words; the view is absent when the reader may not read it any more. */
    readonly said: (view: InstanceView | undefined) => string
    readonly fail: Fail
    /** The task left the reader's hands, so the page offers the next one. */
    readonly onward?: boolean
    /** A dialog may open while the server answers; what it sends waits for that answer. */
    readonly opens?: boolean
  }) => Promise<boolean>
  /** The facts of the newest paint, once no action is on its way. */
  readonly settled: () => Promise<Facts | undefined>
  readonly render: (flash?: string) => Promise<void>
  /** The open sheet's own reader, so a paint can carry its work over. */
  work: (() => Work | undefined) | undefined
  /** What the paint before left in the open sheet. */
  readonly carried: () => Work | undefined
}

export const currentOf = (view: InstanceView): TrackerStep | undefined =>
  view.tracker.find((step) => step.key === view.status.currentStep)
