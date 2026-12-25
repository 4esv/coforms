// What the preferences say and read, apart from React.

import type { Sync } from '../../../app/sync.js'
import { humanize } from '../../lib/words.js'

export interface KindWords {
  readonly label: string
  readonly about: string
}

const KINDS: Readonly<Record<string, KindWords>> = {
  assigned: { label: 'Assigned to you', about: 'A request waits for you or your group' },
  reassigned: {
    label: 'Reassigned to you',
    about: 'Somebody assigned you a request that another person had',
  },
  returned: { label: 'Returned for changes', about: 'A request of yours needs a change' },
  mentioned: { label: 'Mentioned', about: 'Somebody names you in a comment' },
  decided: { label: 'Decision on your request', about: 'A step approves or rejects it' },
  completed: { label: 'Your request is completed', about: 'The last step is done' },
  reminder: { label: 'Due soon', about: 'The reminder that the form sends before a step is due' },
  overdue: { label: 'Overdue', about: 'A request that waits for you is past its due time' },
  closed: { label: 'Withdrawn or cancelled', about: 'While the request was with you' },
  'stand-in': {
    label: 'Absences',
    about: 'You begin to stand in for somebody, your own absence is over, or your stand-in left',
  },
  unroutable: { label: 'No assignee', about: 'A request of a form that you own reaches nobody' },
}

export const kindWords = (kind: string): KindWords =>
  KINDS[kind] ?? { label: humanize(kind), about: '' }

/** The time zones that the browser knows, its own first. */
export function zones(): { readonly value: string; readonly label: string }[] {
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone
  return [
    { value: 'browser', label: `Same as the browser (${zoneName(own)})` },
    ...['UTC', ...Intl.supportedValuesOf('timeZone')].map((zone) => ({
      value: zone,
      label: zoneName(zone),
    })),
  ]
}
const zoneName = (zone: string): string => zone.replaceAll('_', ' ')

/** "2.3 MB". */
export function bytes(value: number): string {
  if (value < 1000) return `${value} B`
  if (value < 1_000_000) return `${Math.round(value / 1000)} kB`
  return `${(value / 1_000_000).toFixed(1)} MB`
}

export interface Kept {
  readonly unsent: number
  readonly files: number
  readonly bytes: number | undefined
}

/** What this browser holds of the product for this person. */
export async function keptHere(sync: Sync): Promise<Kept> {
  const unsent = (await sync.store?.pending().catch(() => []))?.length ?? 0
  let files = 0
  let used: number | undefined
  try {
    for (const name of await caches.keys()) {
      files += (await (await caches.open(name)).keys()).length
    }
    used = (await navigator.storage.estimate()).usage
  } catch {
    // A sandboxed frame and a plain http address have no such storage.
  }
  return { unsent, files, bytes: used }
}

/** Forget what a person chose for this device (lib/prefs.ts). */
export function clearChoices(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('coforms.pref.')) localStorage.removeItem(key)
    }
  } catch {
    // Nothing was kept.
  }
}
