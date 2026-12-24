// After a request went out: its page, and one line that says where it is now.

import { listInstances, readInstance } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { navigate } from '../../lib/router.js'
import { useToast } from '../../lib/toast.js'
import { humanize } from '../../lib/words.js'
import type { Fill } from './useFill.js'

/** "Submitted as REQ-1042. Waiting on Diane Kaplan." */
export async function submittedWords(instanceId: string, again: boolean): Promise<string> {
  const view = await readInstance(instanceId)
  const said = `${again ? 'Resubmitted' : 'Submitted'} as ${view.number}.`
  const step = view.status.currentStep
  if (step === undefined) return `${said} It is complete.`
  const list = await listInstances(
    undefined,
    undefined,
    undefined,
    undefined,
    'me',
    instanceId,
    undefined,
    1
  ).catch(() => undefined)
  const row = list?.items.find((entry) => entry.id === instanceId)
  const [first] = row?.assignees ?? []
  const others = (row?.assigneeCount ?? 0) - 1
  const name = view.stepLabel ?? humanize(step)
  return first === undefined
    ? `${said} Next step: ${name}.`
    : `${said} Waiting on ${first.displayName}${others > 0 ? ` and ${others} more` : ''}.`
}

export function useSubmitted(fill: Fill, instanceId: string): () => void {
  const toast = useToast()
  return () => {
    navigate(to.request(instanceId), { replace: true })
    const page = window.location.pathname
    void submittedWords(instanceId, fill.returned)
      .catch(() => 'The request was submitted.')
      .then((body) => {
        // Who went on in the meantime does not need it on another page.
        if (window.location.pathname === page) toast({ body, about: instanceId })
      })
  }
}
