// A phone ends a page that is out of sight without a word to it, so the last
// moment to save is when it goes out of sight.

import { commitTyped } from '../../ui/form/typed.js'

/** Call `save` when the page is put away. Answers how to stop. */
export function onLeaving(save: () => void, page: Document = document): () => void {
  const look = (): void => {
    if (page.visibilityState !== 'hidden') return
    commitTyped(page)
    save()
  }
  page.addEventListener('visibilitychange', look)
  return () => page.removeEventListener('visibilitychange', look)
}
