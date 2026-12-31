// A number and a date become an answer when the focus leaves them. Some acts
// come before that: a tap on a button of an iPhone leaves the focus where it
// is, and so do a shortcut and a page that is put away.

const AT_THE_END = ['number', 'money', 'date', 'repeating']
  .map((control) => `[data-control="${control}"]`)
  .join(', ')

/** Make the value that somebody is typing count now. The focus stays in its field. */
export function commitTyped(page: Document = document): void {
  const at = page.activeElement as HTMLElement | null
  if (at === null || at.closest(AT_THE_END) === null) return
  at.blur()
  at.focus({ preventScroll: true })
}
