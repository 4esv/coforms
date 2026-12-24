// VT-10, I6: how a search reads its text and orders what it finds.
//
// The text is a few words. A result holds every word somewhere in what the
// reader sees of it. The functions are pure (I6) and authorize nothing: the
// caller searches only what the reader may see (I8).

/** The words of a search in lower case; `#1042` and `1042` name a request as `REQ-1042` does. */
export function searchTerms(text: string): readonly string[] {
  return fold(text)
    .split(/\s+/)
    .map((word) => word.replace(/^#(?=\d)/, ''))
    .filter((word) => word !== '')
}

/** Whether the texts together hold every word. */
export function holdsTerms(terms: readonly string[], texts: readonly string[]): boolean {
  return foldedHolds(terms, fold(texts.join('\n')))
}

/** Whether a text that `fold` made holds every word. */
export function foldedHolds(terms: readonly string[], folded: string): boolean {
  return terms.length > 0 && terms.every((term) => folded.includes(term))
}

/**
 * How well a result fits, 0 first: its number or key is what was typed, a
 * line of its text starts with the words, a word starts with the first one, or
 * the words stand somewhere in it.
 */
export function searchRank(terms: readonly string[], key: string, name: string): number {
  return foldedRank(terms, fold(`${key}\n${name}`))
}

/** The rank of a folded text whose first line is the key. */
export function foldedRank(terms: readonly string[], folded: string): number {
  const said = terms.join(' ')
  const end = folded.indexOf('\n')
  const key = folded.slice(0, end)
  if (key === said || key === `req-${said}`) return 0
  if (folded.includes(`\n${said}`)) return 1
  return /[\p{L}\p{N}]/u.test(folded.charAt(folded.indexOf(terms[0] ?? '') - 1)) ? 3 : 2
}

/** Lower case without accents, so "jose" finds "José". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}
