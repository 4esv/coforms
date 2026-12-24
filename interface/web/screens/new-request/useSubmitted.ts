// After a request went out: its page, and one line that says where it is now.

import { useToast } from '@astryxdesign/core/Toast'
import { listInstances, readInstance } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { navigate } from '../../lib/router.js'
import { humanize } from '../../lib/words.js'
import type { Fill } from './useFill.js'

/** "Submitted as REQ-1042. Waiting on Diane Kaplan at Department approval." */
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
  const who =
    first === undefined ? '' : `${first.displayName}${others > 0 ? ` and ${others} more` : ''} at `
  return `${said} Waiting on ${who}${view.stepLabel ?? humanize(step)}.`
}

export function useSubmitted(fill: Fill, instanceId: string): () => void {
  const toast = useToast()
  return () => {
    navigate(to.request(instanceId), { replace: true })
    void submittedWords(instanceId, fill.returned)
      .catch(() => 'The request was submitted.')
      .then((body) => toast({ body, autoHideDuration: 8000 }))
  }
}
