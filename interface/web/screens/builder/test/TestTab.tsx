// DR-1, DR-3, DR-4, DR-5, FM-2, S05, S08: preview and test. The form as each
// person of the workflow sees it, and a run of it: who gets it and why, what
// each decision does, which emails go out and when. A run stores nothing and
// sends nothing; the server computes it with the engine of a real request (I7).

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { stepName } from '../../../../app/builder/edits.js'
import { readModel, splitList } from '../../../../app/builder/model.js'
import { type DryRunResult, dryRunFlow, readFlow } from '../../../../client/client.js'
import { list } from '../../../lib/conditions.js'
import { problemOf } from '../../../lib/errors.js'
import { useQuery } from '../../../lib/query.js'
import { useSession } from '../../../lib/session.js'
import { fieldWords } from '../../../lib/words.js'
import { PersonField } from '../../../ui/fields.js'
import {
  Field,
  Fields,
  FormSections,
  formState,
  type JsonValue,
  type Values,
} from '../../../ui/form/index.js'
import { EmptyState, TextSkeleton } from '../../../ui/page.js'
import { usePhone } from '../../../ui/table.js'
import { Split } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { labelOfOutcome, whoWords } from '../workflow/facts.js'
import { useWorkflowPeople } from '../workflow/people.js'
import { Result } from './Result.js'
import { dataOf, routeFields, withExamples } from './run.js'
import css from './test.module.css'

const DAY = 1440
const LATER: readonly { readonly value: string; readonly label: string }[] = [
  { value: '0', label: 'When it is submitted' },
  { value: String(DAY), label: '1 day later' },
  { value: String(3 * DAY), label: '3 days later' },
  { value: String(5 * DAY), label: '5 days later' },
  { value: String(7 * DAY), label: '7 days later' },
  { value: String(14 * DAY), label: '14 days later' },
]

/** The example answers stay in this browser tab, for the next run. */
const keep = (slug: string): string => `coforms.test.${slug}`
function kept(slug: string): Values {
  try {
    return JSON.parse(sessionStorage.getItem(keep(slug)) ?? '{}') as Values
  } catch {
    return {}
  }
}

export default function TestTab(): ReactNode {
  const builder = useBuilder()
  const { slug, publishedVersion } = builder
  const { me, can } = useSession()
  const phone = usePhone()
  const [values, setValues] = useState<Values>(() => kept(slug))
  const [version, setVersion] = useState('draft')
  const [as, setAs] = useState<string | undefined>(undefined)
  const [later, setLater] = useState('0')
  const [view, setView] = useState<'form' | 'result'>('form')
  const [running, setRunning] = useState(false)
  const [failed, setFailed] = useState<string | undefined>(undefined)
  const [runs, setRuns] = useState<{ readonly now?: DryRunResult; readonly before?: DryRunResult }>(
    {}
  )

  const published = useQuery(
    version === 'draft' ? null : ['forms', slug, 'version', version],
    () => readFlow(slug, Number(version)),
    { staleMs: Number.POSITIVE_INFINITY }
  )
  const definition = version === 'draft' ? builder.definition : published.data?.definition
  const model = useMemo(
    () => (definition === undefined ? undefined : readModel(definition)),
    [definition]
  )
  useEffect(() => {
    try {
      sessionStorage.setItem(keep(slug), JSON.stringify(values))
    } catch {
      // A browser without storage keeps the answers while the page is open.
    }
  }, [slug, values])

  const answer = (key: string, value: JsonValue | undefined): void =>
    setValues((held) => ({ ...held, [key]: value }))
  const requester = as ?? me.id
  const run = async (minutes = later): Promise<void> => {
    if (model === undefined) return
    setRunning(true)
    setFailed(undefined)
    const wanted = withExamples(model, values, Date.now(), requester)
    setValues(wanted)
    try {
      // The draft on the server is what runs, so the last edits go there first.
      if (version === 'draft' && !(await builder.flush())) {
        setFailed(
          'The last changes of the draft are not saved, so the test would run the version before them.'
        )
        return
      }
      const result = await dryRunFlow(
        {
          version,
          data: dataOf(wanted),
          ...(as === undefined ? {} : { as }),
          ...(minutes === '0' ? {} : { advanceMinutes: Number(minutes) }),
        },
        slug
      )
      setRuns((held) => ({ now: result, ...(held.now === undefined ? {} : { before: held.now }) }))
      setView('result')
    } catch (error: unknown) {
      setFailed(problemOf(error).message)
    } finally {
      setRunning(false)
    }
  }
  const versions = Array.from(
    { length: publishedVersion ?? 0 },
    (_, index) => (publishedVersion ?? 0) - index
  )
  const asked = model === undefined ? [] : routeFields(model)
  const routeKeys = new Set(asked.map((field) => field.key))
  const state =
    definition === undefined || model?.steps[0] === undefined
      ? undefined
      : formState(definition, model.steps[0].key, values, { me: requester })

  const settings = (
    <form
      className={css.settings}
      onSubmit={(event) => {
        event.preventDefault()
        void run()
      }}
    >
      <Selector
        label="Version"
        value={version}
        options={[
          { value: 'draft', label: 'Draft, with the changes so far' },
          ...versions.map((number, index) => ({
            value: String(number),
            label: index === 0 ? `Version ${number}, live` : `Version ${number}`,
          })),
        ]}
        onChange={(value: string | null) => {
          setVersion(value ?? 'draft')
          setRuns({})
          setView('form')
        }}
      />
      {can('org.impersonate') ? (
        <div>
          <PersonField
            label="Submitted by"
            value={requester}
            onChange={(id) => setAs(id === me.id ? undefined : id)}
          />
          {as === undefined ? null : (
            <p className={css.quiet}>The audit log records that you tested as this person.</p>
          )}
        </div>
      ) : null}
      {asked.length === 0 || state === undefined ? null : (
        <fieldset className={css.asked}>
          <legend>Answers that decide the route</legend>
          <Fields>
            {state.fields
              .filter((field) => routeKeys.has(field.key))
              .map((field) => (
                <Field
                  key={field.key}
                  field={field}
                  value={values[field.key]}
                  onChange={(value) => answer(field.key, value)}
                />
              ))}
          </Fields>
        </fieldset>
      )}
      <Selector
        label="Clock of the test"
        value={later}
        options={[...LATER]}
        onChange={(value: string | null) => {
          setLater(value ?? '0')
          if (runs.now !== undefined) void run(value ?? '0')
        }}
      />
      <Button
        type="submit"
        label="Run test"
        variant="primary"
        isLoading={running}
        width="100%"
        data-run-test=""
      />
      <p className={css.quiet}>A field without an answer gets an example.</p>
    </form>
  )
  const names = { [me.id]: me.displayName }
  return (
    <div className={css.page}>
      <Banner
        status="info"
        container="section"
        title="This is a test. It sends no email, stores no request and changes nothing."
        data-test-note=""
      />
      <Split id="test" {...(phone ? {} : { start: settings, startLabel: 'Test settings' })}>
        <div className={css.tabs}>
          <TabList
            value={view}
            onChange={(next) => setView(next === 'result' ? 'result' : 'form')}
            aria-label="Test"
            size="sm"
          >
            <Tab value="form" label="Form" />
            <Tab value="result" label="Result" />
          </TabList>
        </div>
        {failed === undefined ? null : (
          <Banner status="error" container="section" title={`The test did not run: ${failed}`} />
        )}
        <div className={css.region} data-view={view}>
          {phone && view === 'form' ? settings : null}
          {definition === undefined || model === undefined ? (
            published.problem === undefined ? (
              <TextSkeleton lines={6} />
            ) : (
              <EmptyState
                title="This version did not load"
                description={published.problem.message}
              />
            )
          ) : view === 'form' ? (
            <Preview
              definition={definition}
              model={model}
              values={values}
              me={requester}
              names={names}
              onChange={answer}
              onFill={() => setValues(withExamples(model, values, Date.now(), requester))}
              onClear={() => setValues({})}
            />
          ) : runs.now === undefined ? (
            <EmptyState
              title="No test has run"
              description="A test shows who gets the request, why, and what each decision does."
              action={<Button label="Run test" isLoading={running} onClick={() => void run()} />}
            />
          ) : (
            <Result
              result={runs.now}
              before={runs.before}
              model={model}
              fields={fieldWords(definition)}
              later={Number(later)}
              busy={running}
            />
          )}
        </div>
      </Split>
    </div>
  )
}

/** The form of each step, as the person who gets it sees it. */
function Preview(props: {
  readonly definition: Readonly<Record<string, unknown>>
  readonly model: ReturnType<typeof readModel>
  readonly values: Values
  readonly me: string
  readonly names: Readonly<Record<string, string>>
  readonly onChange: (key: string, value: JsonValue | undefined) => void
  readonly onFill: () => void
  readonly onClear: () => void
}): ReactNode {
  const { words: targetWords } = useWorkflowPeople(useBuilder())
  const { definition, model, values } = props
  const [key, setKey] = useState(model.steps[0]?.key ?? '')
  const [width, setWidth] = useState('desktop')
  const phone = usePhone()
  const index = Math.max(
    0,
    model.steps.findIndex((step) => step.key === key)
  )
  const step = model.steps[index]
  if (step === undefined) return null
  const state = formState(definition, step.key, values, { me: props.me })
  const outcomes =
    index === 0
      ? ['Submit']
      : splitList(step.outcomes).map((outcome) => labelOfOutcome(step, outcome))
  return (
    <div className={css.preview} data-preview={step.key}>
      <div className={css.previewBar}>
        <Selector
          label="Show the form as"
          size="sm"
          width={phone ? '100%' : 340}
          value={step.key}
          options={model.steps.map((entry, at) => ({
            value: entry.key,
            label: at === 0 ? 'Requester' : whoWords(entry, at, targetWords),
            description: `Step ${at + 1}: ${stepName(entry)}`,
          }))}
          onChange={(next: string | null) => setKey(next ?? '')}
        />
        {phone ? null : (
          <SegmentedControl label="Width" size="sm" value={width} onChange={setWidth}>
            <SegmentedControlItem value="desktop" label="Desktop" />
            <SegmentedControlItem value="phone" label="Phone" />
          </SegmentedControl>
        )}
        <span className={css.previewActs}>
          <Button label="Fill with examples" size="sm" variant="ghost" onClick={props.onFill} />
          <Button label="Clear" size="sm" variant="ghost" onClick={props.onClear} />
        </span>
      </div>
      <section className={css.sheet} data-width={width} aria-label={`${stepName(step)}, a preview`}>
        <p className={css.sheetStep}>
          Step {index + 1}: {stepName(step)}
        </p>
        {state.fields.length === 0 ? (
          <p className={css.quiet}>
            This step shows no fields. The assignee sees only what they can choose.
          </p>
        ) : (
          <FormSections
            key={step.key}
            state={state}
            values={values}
            names={props.names}
            onChange={props.onChange}
          />
        )}
        <p className={css.choose}>
          <span className={css.quiet}>
            {index === 0 ? 'The requester can' : 'The assignee can choose'}
          </span>{' '}
          {list(outcomes, 'or')}
        </p>
      </section>
    </div>
  )
}
