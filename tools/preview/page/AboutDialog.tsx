// What runs here, where the work is and what the clock does.

import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import type { ReactNode } from 'react'
import type { Keeping } from '../worker.js'
import { ABOUT, useHost } from './host.js'
import css from './page.module.css'

const WHERE: Readonly<Record<Keeping, string>> = {
  saving: 'The last change is being saved in this browser.',
  saved: 'In this browser. A reload or a later visit finds it, and nobody else can see it.',
  nowhere: 'Nowhere. This browser gives the page no storage, so your work ends with the page.',
  elsewhere: 'The workspace is open in another tab, and that tab saves. Work in this one is lost.',
}

const date = (at: number, options: Intl.DateTimeFormatOptions): string =>
  new Date(at).toLocaleString('en-US', options)

export function AboutDialog(props: {
  readonly open: boolean
  readonly onClose: () => void
}): ReactNode {
  const { keeping, ahead } = useHost()
  if (!props.open) return null
  const rows: readonly (readonly [string, string])[] = [
    [
      'What runs',
      'The complete CoForms server with its PostgreSQL database, inside this page. No data leaves the browser and no email is sent.',
    ],
    [
      'Organization',
      `${ABOUT.organization}. The university, its people and its requests are invented.`,
    ],
    ['Your work', WHERE[keeping]],
    [
      'Clock',
      `${date(Date.now() + ahead, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. It stops while the page is closed, so nothing becomes late while you are away.`,
    ],
    [
      'Version',
      `CoForms ${ABOUT.version}, built ${date(ABOUT.at, { month: 'long', day: 'numeric', year: 'numeric' })}`,
    ],
  ]
  return (
    <Dialog isOpen onOpenChange={(next) => !next && props.onClose()} width={560} padding={5}>
      <DialogHeader
        title="About this workspace"
        onOpenChange={(next) => !next && props.onClose()}
      />
      <dl className={css.about}>
        {rows.map(([term, text]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <div className={css.aboutEnd}>
        <Button label="Close" onClick={props.onClose} />
      </div>
    </Dialog>
  )
}
