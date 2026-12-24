// The address of a form without a word of what to do there: the builder for a
// person who may change it, else a new request. A link in the audit log, a
// request or an old email leads here.

import { useEffect } from 'react'
import { to } from '../../lib/addresses.js'
import { navigate, type ScreenProps } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'

export default function FormPage({ params }: ScreenProps): null {
  const { can } = useSession()
  const form = params.form ?? ''
  const next = ['flow.build', 'flow.edit', 'flow.dryrun'].some((scope) => can(scope, form))
    ? to.editForm(form)
    : to.newRequest(form)
  useEffect(() => navigate(next, { replace: true }), [next])
  return null
}
