// After a request went out: its page, whose first line says where it is now.

import { type InstanceView, readInstance } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { type News, tellNews } from '../../lib/news.js'
import { navigate } from '../../lib/router.js'
import { usePeople } from '../../lib/session.js'
import { useToast } from '../../lib/toast.js'
import { detailOf, readTurn } from '../request/decided.js'
import type { Fill } from './useFill.js'

/** "Submitted as REQ-1042. Now with Diane Kaplan, due Dec 29." */
async function submittedNews(
  instanceId: string,
  again: boolean,
  nameOf: (id: string, names: InstanceView['names']) => string
): Promise<News> {
  const [view, turn] = await Promise.all([readInstance(instanceId), readTurn(instanceId)])
  return {
    about: instanceId,
    version: view.version,
    title: `${again ? 'Resubmitted' : 'Submitted'} as ${view.number}`,
    detail: detailOf(view, (id) => nameOf(id, view.names), turn, Date.now()),
  }
}

export function useSubmitted(fill: Fill, instanceId: string): () => void {
  const toast = useToast()
  const { nameOf } = usePeople()
  return () => {
    navigate(to.request(instanceId), { replace: true })
    const page = window.location.pathname
    void submittedNews(instanceId, fill.returned, nameOf).then(
      (news) => {
        // Who went on in the meantime does not need it on another page.
        if (window.location.pathname === page) tellNews(news)
      },
      () => toast({ body: 'The request was submitted.' })
    )
  }
}
