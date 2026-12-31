// A submit that waits for the connection, on the form and on its review.

import { Banner } from '@astryxdesign/core/Banner'
import type { ReactNode } from 'react'

/** The queue of a tab ends with it, so a submit that waits needs the page to stay (ADR 0007). */
export function SubmitWaits(): ReactNode {
  return (
    <Banner
      container="section"
      status="info"
      title="This request is submitted when the connection returns"
      description="Keep this page open until then. The request is on this device only."
      data-submit-waits=""
    />
  )
}
