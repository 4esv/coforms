// One device: the product as one person sees it. Two of them stand side by side
// on a wide window, each with a line that says who it is.

import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import type { ReactNode } from 'react'
import { closeSecond, mounted, type Pane, useHost } from './host.js'
import { PersonMenu } from './PersonMenu.js'
import css from './page.module.css'

export function PaneView({
  pane,
  beside,
}: {
  readonly pane: Pane
  readonly beside: boolean
}): ReactNode {
  const { people } = useHost()
  const name = people.find((person) => person.id === pane.person)?.displayName
  const label = name === undefined ? 'CoForms' : `CoForms as ${name}`
  return (
    <section className={css.pane} data-pane={pane.id} aria-label={label}>
      {beside ? (
        <div className={css.paneHead}>
          <PersonMenu pane={pane} />
          {pane.id === 'second' ? (
            <IconButton
              label="Close the second person"
              icon={<Icon icon="close" size="sm" />}
              variant="ghost"
              size="sm"
              onClick={closeSecond}
              data-close-second=""
            />
          ) : null}
        </div>
      ) : null}
      <div className={css.frames}>
        {pane.frames.map((frame, index) => {
          const last = index === pane.frames.length - 1
          return (
            <iframe
              key={frame.key}
              ref={(element) => {
                mounted(frame.key, element)
                return () => mounted(frame.key, null)
              }}
              title={label}
              src={new URL('app.html', document.baseURI).href}
              allow="clipboard-write"
              className={css.frame}
              data-live={last ? '' : undefined}
              data-waiting={last && !pane.shown && pane.frames.length > 1 ? '' : undefined}
              inert={!last}
            />
          )
        })}
      </div>
    </section>
  )
}
