// The dates and times of a person: which order, which clock, which time zone.
// The choice is of this device. lib/words.ts writes every date with it.

import { onPref, readPref, usePref } from './prefs.js'
import { type DateFormat, setDateFormat } from './words.js'

export interface DateChoice {
  readonly order: 'browser' | 'day' | 'month'
  readonly clock: 'browser' | '12' | '24'
  /** An IANA name, or `browser`. */
  readonly zone: string
}
const AS_BROWSER: DateChoice = { order: 'browser', clock: 'browser', zone: 'browser' }

export function formatOf(choice: DateChoice): DateFormat {
  return {
    ...(choice.order === 'browser' ? {} : { locale: choice.order === 'day' ? 'en-GB' : 'en-US' }),
    ...(choice.clock === 'browser' ? {} : { hour12: choice.clock === '12' }),
    ...(choice.zone === 'browser' ? {} : { timeZone: choice.zone }),
  }
}

const apply = (): void => setDateFormat(formatOf(readPref('dates', AS_BROWSER)))
apply()
onPref(apply)

/** The choice and how to change it. The start of the interface uses it, so every page follows. */
export const useDateChoice = () => usePref<DateChoice>('dates', AS_BROWSER)
