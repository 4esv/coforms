// RT-2, A5: the name of the control that a person is in, as the page itself
// says it to them, so the others read the same words.

/** What the name of a control needs of an element. */
export interface Named {
  readonly tagName: string
  readonly textContent: string | null
  getAttribute(name: string): string | null
  closest(selector: string): unknown
  readonly labels?: ArrayLike<{ readonly textContent: string | null }> | null
  readonly ownerDocument: { getElementById(id: string): Pick<Named, 'textContent'> | null }
}

/** The settings of the form, of a step or of a field: what one changes the form in. */
const SETTINGS = '[data-panel], [data-settings], [role="dialog"], dialog'

/** The label of the control with the focus, or nothing when it changes no part of the form. */
export function controlName(element: Named): string | undefined {
  if (element.closest(SETTINGS) === null) return undefined
  const ids = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
  const said = [
    ids.map((id) => element.ownerDocument.getElementById(id)?.textContent ?? '').join(' '),
    element.getAttribute('aria-label'),
    element.labels?.[0]?.textContent,
    // Only a button says its own name; the text of a field is what a person wrote.
    element.tagName === 'BUTTON' ? element.textContent : undefined,
  ]
  const name = said.map((text) => text?.replace(/\s+/g, ' ').trim() ?? '').find(Boolean)
  return name === undefined || name.length > 80 ? undefined : name
}
