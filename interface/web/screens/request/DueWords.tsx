// The due time as part of a line: "Due Dec 28", "Due today, 9:21 PM", and
// "2 days overdue" without a "Due" in front of it.

import type { ReactNode } from 'react'
import { Due, useNow } from '../../ui/status.js'

export function DueWords({ at }: { readonly at: number }): ReactNode {
  const late = at < useNow()
  return (
    <>
      {late ? null : 'Due '}
      <Due at={at} inline />
    </>
  )
}
