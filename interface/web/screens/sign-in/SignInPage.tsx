// The sign-in (SCREENS.md 3.19): one button to the identity provider of the
// organization, or on a demo server the people to choose from, after its key
// when it has one. It runs without a session, so it asks the server what it is.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type FormEvent, type ReactNode, useState } from 'react'
import { openSync } from '../../../app/sync.js'
import {
  chooseDemoPerson,
  giveDemoKey,
  loginUrl,
  readSession,
  readSignInOptions,
  type SignInOptions,
  setClient,
} from '../../../client/client.js'
import { problemOf } from '../../lib/errors.js'
import { useQuery } from '../../lib/query.js'
import { useSearch } from '../../lib/router.js'
import { TextSkeleton, useSlow } from '../../ui/page.js'
import { ServerErrorPage, UnreachablePage } from '../errors/ErrorPages.js'
import { leadsTo, returnPath } from './leads.js'
import { PeopleToChoose } from './PeopleToChoose.js'
import { Standalone } from './Standalone.js'
import css from './sign-in.module.css'

interface Read {
  readonly options: SignInOptions
  /** Who is signed in already on this browser. */
  readonly current: string | undefined
}

async function read(): Promise<Read> {
  setClient({ baseUrl: window.location.origin, token: '' })
  const [options, session] = await Promise.all([
    readSignInOptions(),
    // No session is the usual case here, not a failure.
    readSession().catch(() => undefined),
  ])
  if (session !== undefined) {
    setClient({ baseUrl: window.location.origin, token: '', csrfToken: session.csrfToken })
  }
  return { options, current: session?.principal.id }
}

const PROBLEMS: Readonly<Record<string, { readonly title: string; readonly text: string }>> = {
  failed: {
    title: 'The sign-in did not finish',
    text: 'The sign-in service of your organization did not confirm who you are. Try again.',
  },
  expired: {
    title: 'The sign-in took too long',
    text: 'It ends after ten minutes. Start again.',
  },
}

export function SignInPage(): ReactNode {
  const [search] = useSearch()
  const answer = useQuery(['sign-in'], read, { staleMs: 60_000 })
  const slow = useSlow(answer.loading)
  const returnTo = returnPath(search.get('returnTo'), window.location.origin)
  const leads = leadsTo(returnTo)
  const problem = search.get('problem') ?? ''
  if (answer.data === undefined) {
    if (answer.problem?.kind === 'offline') {
      return <UnreachablePage onRetry={() => void answer.reload()} />
    }
    if (answer.problem !== undefined) {
      return <ServerErrorPage problem={answer.problem} onRetry={() => void answer.reload()} />
    }
    return slow ? (
      <Standalone title="Sign in">
        <TextSkeleton lines={3} />
      </Standalone>
    ) : null
  }
  const { options, current } = answer.data
  const { organization } = options
  if (options.needsKey === true) return <Key wrong={problem === 'key'} onOpen={answer.reload} />
  if (options.people !== undefined) {
    return (
      <PeopleToChoose
        organization={organization}
        people={options.people}
        current={current}
        onChoose={async (principal) => {
          try {
            // The copy of the person before leaves the device first (I11).
            if (current !== undefined) await (await openSync(current)).destroy()
            await chooseDemoPerson({ principal })
          } catch (error: unknown) {
            return problemOf(error)
          }
          window.location.assign(returnTo)
          return undefined
        }}
      />
    )
  }
  const shown = PROBLEMS[problem]
  return (
    <Standalone
      title="Sign in"
      organization={organization}
      description={
        leads === undefined ? (
          `Use your ${organization === '' ? 'organization' : organization} account.`
        ) : (
          <>
            {`Use your ${organization === '' ? 'organization' : organization} account to open `}
            <span className={css.whole}>{leads}</span>.
          </>
        )
      }
    >
      <div className={css.form}>
        {shown === undefined ? null : (
          <div role="alert">
            <Banner status="error" title={shown.title} description={shown.text} />
          </div>
        )}
        <Button
          label={
            organization === '' ? 'Continue with single sign-on' : `Continue with ${organization}`
          }
          variant="primary"
          size="lg"
          width="100%"
          href={loginUrl(returnTo)}
          data-sign-in=""
        />
      </div>
      <p className={css.help}>Trouble signing in? Contact your administrator.</p>
    </Standalone>
  )
}

/** The key of a protected demo, before anybody is named. */
function Key(props: { readonly wrong: boolean; readonly onOpen: () => Promise<unknown> }) {
  const [key, setKey] = useState('')
  const [sending, setSending] = useState(false)
  const [refused, setRefused] = useState(
    props.wrong ? 'The key of this link is not right. Enter it here.' : undefined
  )
  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (key === '' || sending) return
    setSending(true)
    try {
      await giveDemoKey({ key })
      await props.onOpen()
    } catch (error: unknown) {
      const problem = problemOf(error)
      setRefused(
        problem.kind === 'no-access'
          ? 'This key is not right. Check it, or ask who invited you.'
          : problem.message
      )
      setSending(false)
    }
  }
  return (
    <Standalone
      title="Enter the access key"
      description="This demo is protected. The key is in the message that invited you."
    >
      <form className={css.form} onSubmit={(event) => void send(event)}>
        <TextInput
          label="Access key"
          type="password"
          autoComplete="off"
          hasAutoFocus
          isRequired
          size="lg"
          width="100%"
          value={key}
          onChange={(text) => {
            setKey(text)
            setRefused(undefined)
          }}
          {...(refused === undefined
            ? {}
            : { status: { type: 'error' as const, message: refused } })}
        />
        <Button
          type="submit"
          label="Continue"
          variant="primary"
          size="lg"
          width="100%"
          isLoading={sending}
        />
      </form>
    </Standalone>
  )
}
