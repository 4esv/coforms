// The catalog: which form is the right one, what happens to a request, and how
// long that usually takes. For somebody who starts requests and runs no form.

import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useMemo } from 'react'
import type { FlowPerformance } from '../../../client/client.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useSearch } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { count, duration } from '../../lib/words.js'
import { EmptyState, ErrorState, Page, PageHeader, TextSkeleton, useSlow } from '../../ui/page.js'
import { NoResult } from '../../ui/table.js'
import { type FormRow, titleOf, useDefinitions, usePerformance, useRecentForms } from './data.js'
import css from './forms.module.css'
import { type StepWords, stepsOf } from './starters.js'

export function Catalog({ tabs }: { readonly tabs?: ReactNode }): ReactNode {
  const [search, change] = useSearch()
  const { can } = useSession()
  const forms = useForms()
  const open = useMemo(
    () =>
      ((forms.data ?? []) as readonly FormRow[])
        .filter((form) => form.publishedVersion !== undefined && can('instance.start', form.slug))
        .sort((a, b) => titleOf(a).localeCompare(titleOf(b))),
    [forms.data, can]
  )
  const slugs = useMemo(() => open.map((form) => form.slug), [open])
  const definitions = useDefinitions(slugs)
  const performance = usePerformance(slugs)
  const recent = useRecentForms(slugs.length > 6)
  const slow = useSlow(forms.loading)

  const steps = useMemo(
    () =>
      new Map(
        [...(definitions.data ?? [])].map(([slug, definition]) => [
          slug,
          stepsOf(definition, () => ''),
        ])
      ),
    [definitions.data]
  )
  const q = search.get('q') ?? ''
  const words = q.trim().toLocaleLowerCase()
  const found = open.filter((form) =>
    [
      titleOf(form),
      form.description ?? '',
      form.category ?? '',
      ...(steps.get(form.slug) ?? []).flatMap((s) => [s.title, ...s.questions]),
    ]
      .join('\n')
      .toLocaleLowerCase()
      .includes(words)
  )
  const groups = grouped(found, words === '' ? recent : [])

  return (
    <Page
      header={
        tabs === undefined ? (
          <PageHeader title="Forms" description="Choose a form to start a request." />
        ) : (
          <PageHeader title="Forms" tabs={tabs} />
        )
      }
    >
      <div className={css.catalog}>
        <div className={css.find}>
          <TextInput
            type="search"
            label="Search forms"
            isLabelHidden
            placeholder="Search by name, step or question"
            startIcon="search"
            hasClear
            value={q}
            onChange={(text) => change({ q: text })}
            width="100%"
          />
        </div>
        {forms.problem !== undefined && forms.data === undefined ? (
          <ErrorState
            problem={forms.problem}
            what="The forms"
            onRetry={() => void forms.reload()}
          />
        ) : forms.loading ? (
          slow ? (
            <TextSkeleton lines={9} />
          ) : null
        ) : open.length === 0 ? (
          <EmptyState
            title="No form is open to you"
            description="The owner of a form or an administrator can let you start one."
          />
        ) : found.length === 0 ? (
          <NoResult what="forms" onClear={() => change({ q: null })} />
        ) : (
          groups.map((group) => (
            <section key={group.title} className={css.group} aria-label={group.title}>
              {groups.length === 1 && group.title === ALL ? null : <h2>{group.title}</h2>}
              <ul className={css.rows}>
                {group.forms.map((form) => (
                  <Entry
                    key={form.slug}
                    form={form}
                    steps={steps.get(form.slug)}
                    performance={performance.data?.get(form.slug)}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </Page>
  )
}

const ALL = 'All forms'

/** What the person used last, then the categories, or all under one name. */
export function grouped(
  forms: readonly FormRow[],
  recent: readonly string[]
): readonly { readonly title: string; readonly forms: readonly FormRow[] }[] {
  const used = recent.flatMap((slug) => forms.find((form) => form.slug === slug) ?? [])
  const categories = [...new Set(forms.map((form) => form.category ?? ALL))].sort((a, b) =>
    a === ALL ? 1 : b === ALL ? -1 : a.localeCompare(b)
  )
  return [
    ...(used.length === 0 ? [] : [{ title: 'Used recently', forms: used }]),
    ...categories.map((title) => ({
      title,
      forms: forms.filter((form) => (form.category ?? ALL) === title),
    })),
  ]
}

function Entry(props: {
  readonly form: FormRow
  readonly steps: readonly StepWords[] | undefined
  readonly performance: FlowPerformance | undefined
}): ReactNode {
  const { form, steps } = props
  const { can } = useSession()
  const title = titleOf(form)
  const time = props.performance?.totals.endToEnd.medianMs
  // Who reads only their own requests gets the time that those took, and the words say so.
  const own = !can('instance.read', form.slug)
  const later = (steps ?? []).slice(1)
  return (
    <li className={css.entry} data-form={form.slug}>
      <div className={css.about}>
        <h3>{title}</h3>
        {form.description === undefined ? null : <p>{form.description}</p>}
        {later.length === 0 ? null : (
          <p className={css.quiet}>
            {later
              .map((step) => step.title + (step.condition === undefined ? '' : ' (if needed)'))
              .join(', ')}
          </p>
        )}
      </div>
      <dl className={css.facts}>
        <div>
          <dt>Steps</dt>
          <dd className="tnum">{steps === undefined ? '–' : steps.length}</dd>
        </div>
        <div>
          {time === undefined ? null : (
            <>
              <dt>{own ? 'Your requests took' : 'Typical time'}</dt>
              <dd className="tnum" title={own ? undefined : 'Over the last 12 weeks'}>
                {duration(time)}
              </dd>
            </>
          )}
        </div>
      </dl>
      <Button
        label="Start request"
        aria-label={`Start request: ${title}`}
        href={to.newRequest(form.slug)}
        {...{ 'data-start': form.slug }}
      />
      <span className="sr-only">{steps === undefined ? '' : count(steps.length, 'step')}</span>
    </li>
  )
}
