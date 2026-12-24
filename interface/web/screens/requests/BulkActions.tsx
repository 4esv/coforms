// The bar over the list while requests are selected: what can be done with
// them, and for what cannot, why.

import { Button } from '@astryxdesign/core/Button'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import type { ReactNode } from 'react'
import type { RequestRow } from '../../data/requests.js'
import { SelectionBar, usePhone } from '../../ui/table.js'
import { type ActKind, planWords } from './plan.js'
import type { RequestActs } from './useRequestActs.js'

/** The server takes so many in one call. */
const MOST = 100

const LABEL: Readonly<Record<ActKind, string>> = {
  approve: 'Approve',
  claim: 'Claim',
  release: 'Release',
  remind: 'Remind',
  reassign: 'Reassign',
  cancel: 'Cancel requests',
}

export function BulkActions(props: {
  readonly rows: readonly RequestRow[]
  readonly acts: RequestActs
  readonly onClear: () => void
  readonly onExport: () => void
}): ReactNode {
  const { rows, acts } = props
  const phone = usePhone()
  const why = (kind: ActKind): string | undefined => {
    if (rows.length > MOST) return `Select ${MOST} requests or fewer`
    const plan = acts.plan(kind, rows)
    return plan.can.length === 0 ? planWords(kind, plan) : undefined
  }
  /** An action that no selected request could ever take by this person is not offered. */
  const mayEver = (kind: ActKind): boolean =>
    acts.plan(kind, rows).left.some(({ reason }) => reason !== 'no-right') ||
    acts.plan(kind, rows).can.length > 0
  const button = (kind: ActKind): ReactNode => {
    const reason = why(kind)
    return (
      <Button
        key={kind}
        label={LABEL[kind]}
        size={phone ? 'md' : 'sm'}
        variant="secondary"
        isDisabled={reason !== undefined}
        {...(reason === undefined ? {} : { tooltip: reason })}
        onClick={() => acts.start(kind, rows)}
        data-bulk={kind}
      />
    )
  }
  const shown = (
    phone ? ['approve', 'reassign'] : ['approve', 'claim', 'remind', 'reassign']
  ).filter((kind) => mayEver(kind as ActKind)) as ActKind[]
  const rest = (['claim', 'remind', 'release', 'cancel'] as const).filter(
    (kind) => !shown.includes(kind) && mayEver(kind)
  )
  return (
    <SelectionBar count={rows.length} onClear={props.onClear}>
      {shown.map(button)}
      <MoreMenu
        label="More actions on the selected requests"
        size={phone ? 'md' : 'sm'}
        items={[
          ...rest.map((kind) => ({
            label: LABEL[kind],
            isDisabled: why(kind) !== undefined,
            ...(why(kind) === undefined ? {} : { description: why(kind) }),
            ...(kind === 'cancel' ? { variant: 'destructive' as const } : {}),
            onClick: () => acts.start(kind, rows),
          })),
          { label: 'Export selected (CSV)', onClick: props.onExport },
        ]}
      />
    </SelectionBar>
  )
}
