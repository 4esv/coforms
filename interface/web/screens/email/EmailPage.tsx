// The email that the server sends (SCREENS.md 3.15): did it arrive, and what
// does it say. Delivery is first, because that is the question of the day.

import type { ReactNode } from 'react'
import type { ScreenProps } from '../../lib/router.js'
import { usePath, useSearch } from '../../lib/router.js'
import { ViewTabs } from '../../ui/filters.js'
import { Page, PageHeader } from '../../ui/page.js'
import { Delivery } from './Delivery.js'
import { Templates } from './Templates.js'

export default function EmailPage(_: ScreenProps): ReactNode {
  const [search, change] = useSearch()
  const path = usePath()
  const asked = path.endsWith('/delivery') ? 'delivery' : search.get('tab')
  const tab = asked === 'templates' ? 'templates' : 'delivery'
  return (
    <Page
      body="fill"
      header={
        <PageHeader
          title="Email"
          tabs={
            <ViewTabs
              label="Parts"
              value={tab}
              onChange={(next) =>
                change(
                  {
                    tab: next === 'delivery' ? null : next,
                    template: null,
                    status: null,
                    form: null,
                    q: null,
                    period: null,
                  },
                  { push: true }
                )
              }
              views={[
                { key: 'delivery', label: 'Delivery' },
                { key: 'templates', label: 'Templates' },
              ]}
            />
          }
        />
      }
    >
      {tab === 'delivery' ? <Delivery /> : <Templates />}
    </Page>
  )
}
