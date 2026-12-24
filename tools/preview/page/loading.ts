// The browser edition: the wait before the first screen. index.html holds the
// outline of the product, so it shows before any script runs; this module says
// how far the start is, and what went wrong.

const find = <T extends HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector)
  if (element === null) throw new Error(`index.html has no ${selector}`)
  return element
}
const root = find('#loading')
const line = find('[data-loading-line]')
const meter = find('[data-loading-meter]')
const problem = find('[data-loading-problem]')
const reason = find('[data-loading-reason]')
const button = find<HTMLButtonElement>('[data-loading-again]')

export const loading = {
  begin(): void {
    problem.hidden = true
    root.hidden = false
    delete root.dataset.failed
    loading.say('Starting the workspace', 0)
  },
  say(text: string, share: number): void {
    line.textContent = text
    meter.style.setProperty('--share', String(share))
    // The bar has the same line when the first screen shows before the server runs.
    document.documentElement.style.setProperty('--started', String(share))
  },
  /** The first screen shows. Answers whether the outline was still there. */
  done(): boolean {
    const was = !root.hidden
    root.hidden = true
    return was
  },
  fail(error: string, again: () => void): void {
    root.hidden = false
    root.dataset.failed = ''
    problem.hidden = false
    reason.textContent = error
    line.textContent = 'The workspace did not start'
    button.onclick = again
  },
}
