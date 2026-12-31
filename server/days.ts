// VT-7, VT-12: days as people count them, for the ranges and the orders of the
// request list. A day starts at midnight in the zone of the reader, and a range
// can name a day by its distance from today, so a saved view stays true.

const DAY_MS = 86_400_000
const formats = new Map<string, Intl.DateTimeFormat>()

function formatOf(zone: string): Intl.DateTimeFormat {
  const known = formats.get(zone)
  if (known !== undefined) return known
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })
  // The names are the few hundred of the IANA database, which `Intl` checks.
  formats.set(zone, format)
  return format
}

/** Whether `Intl` knows a time zone by this name. */
export function isZone(zone: string): boolean {
  try {
    formatOf(zone)
    return true
  } catch {
    return false
  }
}

/** The wall clock of a zone at a time, as if it were UTC. */
function wallClock(at: number, zone: string): number {
  const parts = Object.fromEntries(
    formatOf(zone)
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)])
  )
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = parts
  return Date.UTC(year, month - 1, day, hour, minute, second)
}

/** The number of the day that a time falls on in a zone, counted from 1970. */
export function dayOf(at: number, zone: string): number {
  return Math.floor(wallClock(at, zone) / DAY_MS)
}

/** The time at which a day starts in a zone. */
export function startOfDay(day: number, zone: string): number {
  const midnight = day * DAY_MS
  // Two steps, because the first may land on the other side of a clock change.
  const first = midnight - (wallClock(midnight, zone) - midnight)
  const second = midnight - (wallClock(first, zone) - first)
  // Where the clocks go forward at midnight, as in Chile, the day has no midnight
  // and the second step ends in the day before. The day starts at the change.
  return dayOf(second, zone) === day ? second : first
}

/** The day that a text names: `2027-02-01`, `today`, `today+7` or `today-30`. */
export function readDay(text: string, now: number, zone: string): number | undefined {
  const relative = /^today(?:([+-])(\d{1,4}))?$/.exec(text)
  if (relative !== null) {
    const distance = Number(relative[2] ?? 0) * (relative[1] === '-' ? -1 : 1)
    return dayOf(now, zone) + distance
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined
  const at = Date.parse(`${text}T00:00:00Z`)
  // The 30th of February is read as a day of March, which nobody named.
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== text) return undefined
  return at / DAY_MS
}

/** The day that a time falls on in a zone, as `2027-02-01`. */
export function dayName(at: number, zone: string): string {
  return new Date(dayOf(at, zone) * DAY_MS).toISOString().slice(0, 10)
}
