// A quiet line while the reader is away (AS-8): who stands in and until when,
// with the way to end it. A person who is back early sees it on every page.

import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useState } from 'react'
import type { Absence } from '../../client/client.js'
import { to } from '../lib/addresses.js'
import { dayWords } from '../lib/away.js'
import { useSession } from '../lib/session.js'
import { EndAbsence } from '../screens/away/Absences.js'
import { useNow } from '../ui/status.js'
import css from './shell.module.css'

export function AwayLine(): ReactNode {
  const { session } = useSession()
  const now = useNow()
  const [ending, setEnding] = useState<Absence | undefined>(undefined)
  // The session was read when the page opened, so the clock says whether the period still runs.
  const running = (session.away ?? []).filter((one) => one.startsAt <= now && now < one.endsAt)
  const [first, ...others] = running
  if (first === undefined) return null
  return (
    <>
      <div className={css.away} data-away-line="">
        <span>
          {`You are away until ${dayWords(first.until, now)}. `}
          {first.standInGone === true
            ? `${first.standIn.displayName} has no account any more, so nobody stands in. `
            : `${first.standIn.displayName} stands in for you. `}
          <Link href={to.preferences('away')}>
            {others.length === 0 ? 'Details' : `Details, and ${others.length} more`}
          </Link>
        </span>
        <Button label="End now" size="sm" variant="ghost" onClick={() => setEnding(first)} />
      </div>
      {ending === undefined ? null : (
        <EndAbsence absence={ending} onClose={() => setEnding(undefined)} />
      )}
    </>
  )
}
