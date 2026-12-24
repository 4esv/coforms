// The list that a request was opened from, so its page can offer the next one:
// "3 of 21 in Assigned to me". A list writes it when somebody opens a row; it
// lives as long as the tab and holds numbers only.

const KEY = 'coforms.trail'
const MOST = 500

export interface Trail {
  /** The name of the list: "Assigned to me". */
  readonly label: string
  /** The numbers of the requests in the order of the list. */
  readonly items: readonly string[]
  /** The address of the list, with its filters, for the way back. */
  readonly href?: string
}

export function writeTrail(trail: Trail): void {
  try {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ ...trail, items: trail.items.slice(0, MOST) })
    )
  } catch {
    // Without storage the page falls back to the inbox.
  }
}

/** The list that holds this request, or undefined when it came from another place. */
export function readTrail(number: string): Trail | undefined {
  try {
    const held = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as Trail | null
    return held?.items.includes(number) === true ? held : undefined
  } catch {
    return undefined
  }
}
