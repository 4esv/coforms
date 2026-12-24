// The form while it loads, in the places where it will stand.

import { Heading } from '@astryxdesign/core/Heading'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import type { ReactNode } from 'react'
import { usePageTitle, useSlow } from '../../ui/page.js'
import css from './fill.module.css'

const ROWS = ['a', 'b', 'c', 'd', 'e', 'f']

export function FormSkeleton({ title }: { readonly title?: string }): ReactNode {
  usePageTitle(title)
  const slow = useSlow(true)
  return (
    <div className={css.page} aria-busy="true">
      <header className={css.header}>
        <div className={css.titleLine}>
          {title === undefined ? (
            <Skeleton width={260} height={24} />
          ) : (
            <Heading level={1}>{title}</Heading>
          )}
        </div>
      </header>
      <div className={css.scroll}>
        <div className={css.columns}>
          <div className={css.main}>
            {slow ? (
              <div className={css.part}>
                {ROWS.map((row, index) => (
                  <div key={row} className={css.links}>
                    <Skeleton width={120 + (index % 3) * 40} height={14} index={index} />
                    <Skeleton width="100%" height={32} index={index} />
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
