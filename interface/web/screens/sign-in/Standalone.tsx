// The frame of a page before or after a session: the mark and the organization
// at the top, one column under it. The pages of the shell do not use it.

import { Heading } from '@astryxdesign/core/Heading'
import type { ReactNode } from 'react'
import { usePageTitle } from '../../ui/page.js'
import css from './sign-in.module.css'

export function Standalone(props: {
  readonly title: string
  readonly organization?: string
  readonly description?: ReactNode
  /** At the end of the top line: what kind of server this is. */
  readonly badge?: ReactNode
  readonly children?: ReactNode
  /** `narrow` for one thing to do, `wide` for a table. */
  readonly width?: 'narrow' | 'wide'
}): ReactNode {
  const { organization = '' } = props
  usePageTitle(props.title)
  return (
    <div className={css.page}>
      <header className={css.top}>
        <img src="/assets/icon.svg" alt="" width={24} height={24} />
        <span className={css.product}>CoForms</span>
        {organization === '' ? null : <span className={css.organization}>{organization}</span>}
        {props.badge}
      </header>
      <main className={css.main} data-width={props.width ?? 'narrow'}>
        <div className={css.intro}>
          <Heading level={1}>{props.title}</Heading>
          {props.description === undefined ? null : <p>{props.description}</p>}
        </div>
        {props.children}
      </main>
    </div>
  )
}
