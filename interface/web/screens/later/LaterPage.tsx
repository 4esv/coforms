// A screen that the rebuild has not reached: its place in the navigation, and
// the classic page that does the work until then. This file goes with the last
// of them.

import { Button } from '@astryxdesign/core/Button'
import type { ReactNode } from 'react'
import type { ScreenProps } from '../../lib/router.js'
import { usePath } from '../../lib/router.js'
import { humanize } from '../../lib/words.js'
import { EmptyState, Page, PageHeader } from '../../ui/page.js'

const part = encodeURIComponent

/** The classic page that does what this address will. */
function classicOf(path: string, params: Readonly<Record<string, string>>): string {
  const [first = '', second = ''] = path.split('/').filter(Boolean)
  const form = params.form
  if (first === 'requests')
    return form === undefined ? '/classic/?forms=1' : `/classic/?flow=${part(form)}`
  if (first === 'forms') {
    if (second === 'new') return '/classic/?new=1'
    return form === undefined ? '/classic/?forms=1' : `/classic/?flow=${part(form)}&builder=1`
  }
  if (first === 'reports') {
    return form === undefined
      ? '/classic/?submissions=1'
      : `/classic/?submissions=1&flow=${part(form)}&view=time`
  }
  const pages: Readonly<Record<string, string>> = {
    people: '/classic/?users=1',
    groups: '/classic/?groups=1',
    email: '/classic/?templates=1',
    audit: '/classic/?changes=1',
  }
  return pages[first] ?? '/classic/'
}

const TITLES: Readonly<Record<string, string>> = {
  '/requests/new': 'New request',
  '/groups': 'Groups and teams',
  '/access': 'Roles and access',
  '/audit': 'Audit log',
}

export default function LaterPage({ params }: ScreenProps): ReactNode {
  const path = usePath()
  const title = TITLES[path] ?? humanize(path.split('/')[1] ?? '')
  return (
    <Page header={<PageHeader title={title} />}>
      <EmptyState
        title="This page is not here yet"
        description="The classic interface has it until then."
        action={<Button label="Open the classic page" href={classicOf(path, params)} />}
      />
    </Page>
  )
}
