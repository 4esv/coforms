// The pages for what went wrong with a whole page (SCREENS.md 3.19). Each says
// what is the case and has one way on. A region that failed uses ErrorState.

import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Icon } from '@astryxdesign/core/Icon'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { usePath } from '../../lib/router.js'
import { exactTime } from '../../lib/words.js'
import { CopyIcon } from '../../ui/icons.js'
import { EmptyState, usePageTitle } from '../../ui/page.js'
import { Standalone } from '../sign-in/Standalone.js'
import css from '../sign-in/sign-in.module.css'

/** An address that no page has; the shell stays around it. */
export function NotFoundPage(): ReactNode {
  const path = usePath()
  usePageTitle('Page not found')
  return (
    <EmptyState
      title="Page not found"
      description={`There is no page at ${path}. The address is wrong, or the page moved.`}
      action={<Button label="Go to Inbox" href={to.inbox()} />}
      page
    />
  )
}

/** What a person can give to whoever runs the server, to find it in the log. */
function Reference({ problem }: { readonly problem: Problem }): ReactNode {
  const [at] = useState(() => Date.now())
  const [copied, setCopied] = useState(false)
  const text = [problem.status, exactTime(at), problem.message].filter(Boolean).join(', ')
  return (
    <div className={css.reference} data-reference="">
      <span>{text}</span>
      <Button
        label={copied ? 'Copied' : 'Copy'}
        size="sm"
        variant="ghost"
        icon={<Icon icon={CopyIcon} size="sm" />}
        clickAction={async () => {
          await navigator.clipboard?.writeText(text).catch(() => undefined)
          setCopied(true)
        }}
      />
    </div>
  )
}

/** The server failed before there was a page. */
export function ServerErrorPage(props: {
  readonly problem: Problem
  readonly onRetry: () => void
}): ReactNode {
  return (
    <Standalone
      title="CoForms has a problem"
      description="The server could not answer. Your work is safe: what you saved is on the server, and what you did not send yet is on this device."
    >
      <div>
        <Button label="Try again" variant="primary" onClick={props.onRetry} />
      </div>
      <Reference problem={props.problem} />
    </Standalone>
  )
}

/** One page of the shell stopped; the others go on. */
export function BrokenPage({ problem }: { readonly problem: Problem }): ReactNode {
  return (
    <div style={{ blockSize: '100%', overflow: 'auto' }}>
      <EmptyState
        title="This page stopped working"
        description="The other pages go on. Load this one again, and tell your administrator when it happens twice."
        action={
          <div className={css.form}>
            <Button label="Load the page again" onClick={() => window.location.reload()} />
            <Reference problem={problem} />
          </div>
        }
      />
    </div>
  )
}

const RETRY_SECONDS = 10

/** No server answers. It tries again by itself and says when. */
export function UnreachablePage({ onRetry }: { readonly onRetry: () => void }): ReactNode {
  const [left, setLeft] = useState(RETRY_SECONDS)
  const retry = useRef(onRetry)
  retry.current = onRetry
  useEffect(() => {
    const timer = setInterval(() => setLeft((held) => held - 1), 1_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (left > 0) return
    setLeft(RETRY_SECONDS)
    retry.current()
  }, [left])
  return (
    <Standalone
      title="CoForms cannot be reached"
      description={
        navigator.onLine === false
          ? 'This device has no connection to the network.'
          : 'Your device is on the network, but the server does not answer.'
      }
    >
      <div>
        <Button
          label="Try now"
          variant="primary"
          onClick={() => {
            setLeft(RETRY_SECONDS)
            onRetry()
          }}
        />
      </div>
      <p className={css.help}>{`Trying again in ${Math.max(1, left)} s.`}</p>
    </Standalone>
  )
}

export function SignedOutPage(): ReactNode {
  return (
    <Standalone
      title="You are signed out"
      description="Nothing of your work is left on this device. On a shared computer, also sign out of your organization."
    >
      <div>
        <Button label="Sign in" variant="primary" href="/sign-in" />
      </div>
    </Standalone>
  )
}

/** The session ended while the person worked: the page stays behind it. */
export function SessionEnded({ onSignIn }: { readonly onSignIn: () => void }): ReactNode {
  return (
    <Dialog isOpen onOpenChange={() => undefined} width={440} purpose="form" padding={5}>
      <DialogHeader title="Your session has ended" />
      <p>Sign in again to go on. What you wrote in a form is kept on this device.</p>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button label="Sign in" variant="primary" onClick={onSignIn} />
      </div>
    </Dialog>
  )
}
