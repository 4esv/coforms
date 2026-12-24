// `/requests/new`: which form. A search first, then the forms that this person
// used last, then all of them by category.

import { Heading } from '@astryxdesign/core/Heading'
import { List, ListItem } from '@astryxdesign/core/List'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useState } from 'react'
import { type FlowSummary, listInstances } from '../../../client/client.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useQuery } from '../../lib/query.js'
import { navigate, useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { humanize } from '../../lib/words.js'
import { EmptyState, ErrorState, Page, PageHeader, useSlow } from '../../ui/page.js'
import { When } from '../../ui/status.js'
import css from './fill.module.css'

/** What a published form says about itself; the first two when the server gives them. */
type FormRow = FlowSummary & { readonly description?: string; readonly category?: string }

const titleOf = (form: FormRow): string => form.title ?? humanize(form.slug)
const RECENT = 5

export default function ChooseFormPage(): ReactNode {
  const { can } = useSession()
  const forms = useForms()
  const [search, change] = useSearch()
  const [q, setQ] = useState(search.get('q') ?? '')
  const slow = useSlow(forms.data === undefined && forms.problem === undefined)
  // The forms of the reader's own last requests, the newest first.
  const mine = useQuery(
    ['requests', 'forms-used'],
    () =>
      listInstances(
        undefined,
        undefined,
        undefined,
        undefined,
        'me',
        undefined,
        'submitted',
        100,
        undefined,
        'desc'
      ),
    { staleMs: 60_000 }
  )
  const open = ((forms.data ?? []) as readonly FormRow[])
    .filter((form) => form.publishedVersion !== undefined && can('instance.start', form.slug))
    .toSorted((a, b) => titleOf(a).localeCompare(titleOf(b)))
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const found = open.filter((form) => {
    const text = `${titleOf(form)} ${form.description ?? ''} ${form.category ?? ''}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const used = new Map<string, number>()
  for (const row of mine.data?.items ?? []) {
    if (!used.has(row.flowSlug)) used.set(row.flowSlug, row.submittedAt ?? 0)
  }
  const recent = [...used.keys()]
    .flatMap((slug) => open.find((form) => form.slug === slug) ?? [])
    .slice(0, RECENT)
  const categories = [...new Set(found.map((form) => form.category ?? ''))].toSorted((a, b) =>
    a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)
  )
  const row = (form: FormRow, last?: number): ReactNode => (
    <ListItem
      key={form.slug}
      href={to.newRequest(form.slug)}
      data-form={form.slug}
      label={titleOf(form)}
      {...(form.description === undefined ? {} : { description: form.description })}
      {...(last === undefined || last === 0
        ? {}
        : {
            endContent: (
              <span className={css.quiet}>
                Last used <When at={last} />
              </span>
            ),
          })}
    />
  )
  const group = (title: string, rows: ReactNode): ReactNode => (
    <section key={title} className={css.chooseGroup} aria-label={title}>
      <Heading level={2}>{title}</Heading>
      <List hasDividers edge="outset" aria-label={title}>
        {rows}
      </List>
    </section>
  )
  const body = (): ReactNode => {
    if (forms.data === undefined) {
      if (forms.problem !== undefined) {
        return (
          <ErrorState
            problem={forms.problem}
            what="The forms"
            onRetry={() => void forms.reload()}
          />
        )
      }
      return slow ? (
        <div className={css.part} aria-busy="true">
          {[220, 180, 260, 200, 240].map((width, index) => (
            <Skeleton key={width} width={width} height={20} index={index} />
          ))}
        </div>
      ) : null
    }
    if (open.length === 0) {
      return (
        <EmptyState
          title="No forms are available to you"
          description="Ask an administrator for access."
        />
      )
    }
    if (found.length === 0) {
      return (
        <EmptyState
          title={`No form matches “${q}”`}
          description="Search for another word, or go through all of them."
          compact
        />
      )
    }
    return (
      <>
        {words.length > 0 || recent.length === 0
          ? null
          : group(
              'Recent',
              recent.map((form) => row(form, used.get(form.slug)))
            )}
        {categories.map((category) =>
          group(
            category === '' ? (categories.length > 1 ? 'Other forms' : 'All forms') : category,
            found.filter((form) => (form.category ?? '') === category).map((form) => row(form))
          )
        )}
      </>
    )
  }
  return (
    <Page width="form" header={<PageHeader title="New request" />}>
      <div className={css.choose}>
        <TextInput
          label="Find a form"
          isLabelHidden
          type="search"
          placeholder="Find a form"
          startIcon="search"
          hasClear
          hasAutoFocus
          size="lg"
          value={q}
          onChange={(next) => {
            setQ(next)
            change({ q: next })
          }}
          onEnter={() => {
            const first = found[0]
            if (words.length > 0 && first !== undefined) navigate(to.newRequest(first.slug))
          }}
        />
        {body()}
      </div>
    </Page>
  )
}
