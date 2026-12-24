// What an action on the task page just did, kept until the instance moves on.
// A claim or a completion re-reads the instance, and so does the notification
// of the same change over the channel. The newest read paints the page, so the
// outcome cannot belong to one read alone (#260, RT-1).

export function createOutcome() {
  let held: { readonly instance: string; readonly text: string; version?: number } | undefined
  return {
    set(instance: string, text: string): void {
      held = { instance, text }
    },
    /** The text a paint of this instance at this version shows, if any. */
    show(instance: string, version: number | undefined): string | undefined {
      if (held === undefined) return undefined
      if (held.instance !== instance || (held.version ?? version) !== version) {
        held = undefined
        return undefined
      }
      held.version = version
      return held.text
    },
  }
}
