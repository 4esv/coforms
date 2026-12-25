// "When you are away" (AS-8, S21): name a stand-in, change or end an absence,
// and see for whom the reader stands in. The same on every device.

import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { type ReactNode, useState } from 'react'
import { useOwnAbsences } from '../../data/away.js'
import { zoneWords } from '../../lib/away.js'
import { EmptyState, ErrorState, PageSection, TextSkeleton } from '../../ui/page.js'
import { Absences, StandingIn } from '../away/Absences.js'
import { AwayDialog } from '../away/AwayDialog.js'

export function WhenAway(): ReactNode {
  const read = useOwnAbsences()
  const [naming, setNaming] = useState(false)
  const [earlier, setEarlier] = useState(false)
  if (read.data === undefined) {
    return read.problem === undefined ? (
      <TextSkeleton lines={6} />
    ) : (
      <ErrorState problem={read.problem} what="Your absences" onRetry={() => void read.reload()} />
    )
  }
  const { absences, standsInFor, timeZone, longestDays } = read.data
  const open = absences.filter((absence) => absence.state !== 'over')
  const over = absences.filter((absence) => absence.state === 'over')
  const name = (
    <Button
      label="Name a stand-in"
      size="sm"
      data-name-stand-in=""
      onClick={() => setNaming(true)}
    />
  )
  return (
    <>
      <PageSection
        title="When you are away"
        note={`Days begin and end at midnight in the ${zoneWords(timeZone)} time zone`}
        {...(open.length === 0 ? {} : { actions: name })}
      >
        {open.length === 0 ? (
          <EmptyState
            compact
            title="No absence is planned"
            description="Name a person who decides for you while you are away. They act in their own name, and the history names you both."
            action={name}
          />
        ) : (
          // The next one first; the server answers the newest period first.
          <Absences absences={[...open].reverse()} timeZone={timeZone} longestDays={longestDays} />
        )}
        {over.length === 0 ? null : (
          <Collapsible
            trigger={`Earlier absences (${over.length})`}
            isOpen={earlier}
            onOpenChange={setEarlier}
          >
            <Absences absences={over} timeZone={timeZone} longestDays={longestDays} />
          </Collapsible>
        )}
      </PageSection>
      {standsInFor.length === 0 ? null : (
        <PageSection
          title="You stand in for"
          note="Their requests are in your inbox while they are away"
        >
          <StandingIn absences={standsInFor} />
        </PageSection>
      )}
      {naming ? (
        <AwayDialog
          timeZone={timeZone}
          longestDays={longestDays}
          onClose={() => setNaming(false)}
        />
      ) : null}
    </>
  )
}
