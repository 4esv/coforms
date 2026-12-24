// The page of one request: the view of a request with the whole screen.

import type { ReactNode } from 'react'
import type { ScreenProps } from '../../lib/router.js'
import { RequestView } from './RequestView.js'

export default function RequestPage({ params }: ScreenProps): ReactNode {
  const id = params.id ?? ''
  return <RequestView key={id} id={id} />
}
