// DF-1, DF-5, FM-1, WF-2, SE-2, I6, ADR 0032: the words of a form. A definition
// names its steps, outcomes, sections and fields by key, and a label says what a
// person reads in place of the key. Every label is optional; without one the key
// is turned into words (wording.ts). A label changes no route and no right.

/** The longest text of each kind. */
export const MAX_LABEL = 80
export const MAX_HELP = 300
export const MAX_DESCRIPTION = 500

/** Read one optional text of a definition, or say which one is wrong. */
export function readWords(body: unknown, what: string, most: number): string | undefined {
  if (body === undefined) return undefined
  if (typeof body !== 'string' || body.trim() === '' || body.length > most) {
    throw new Error(`flow definition: ${what} must be text of 1 to ${most} characters`)
  }
  return body
}

/** Read the optional labels of the outcomes of a step (WF-2): each belongs to an outcome that it has. */
export function readOutcomeLabels(
  body: unknown,
  step: string,
  outcomes: readonly string[] | undefined
): Readonly<Record<string, string>> | undefined {
  if (body === undefined) return undefined
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error(`flow definition: the outcomeLabels of step ${step} must be an object (WF-2)`)
  }
  const labels = body as Record<string, unknown>
  const unknown = Object.keys(labels).find((outcome) => !(outcomes ?? []).includes(outcome))
  if (unknown !== undefined) {
    throw new Error(
      `flow definition: outcomeLabels names ${unknown}, which is no outcome of step ${step} (WF-2)`
    )
  }
  // In the order of the outcomes, so that one definition has one canonical text (I9).
  return Object.fromEntries(
    (outcomes ?? []).flatMap((outcome) => {
      const label = readWords(labels[outcome], `the label of outcome ${outcome}`, MAX_LABEL)
      return label === undefined ? [] : [[outcome, label]]
    })
  )
}
