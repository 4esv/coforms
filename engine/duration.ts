// DR-4, I6: the length of time that a dry run or a test case moves its clock by.

/**
 * The minutes of an ISO 8601 duration of days, hours and minutes (DR-4):
 * `P1D`, `PT4H`, `P3DT12H`, `PT90M`. A month or a year has no fixed length,
 * so the parser refuses them. `name` is where the text stood.
 */
export function minutesOfDuration(text: string, name: string): number {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(text.trim())
  if (match === null || text.trim() === 'P' || text.trim() === 'PT') {
    throw new Error(`${name} takes an ISO 8601 duration of days, hours and minutes, not ${text}`)
  }
  const [, days, hours, minutes] = match
  return Number(days ?? 0) * 24 * 60 + Number(hours ?? 0) * 60 + Number(minutes ?? 0)
}
