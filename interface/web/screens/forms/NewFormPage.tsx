// A new form (SCREENS.md 3.6): a title, and a starting point that already runs
// from the first step to the last. The steps stand beside the choice, drawn from
// the same definition that the server gets.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { FileInput } from '@astryxdesign/core/FileInput'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { describeTarget } from '../../../app/format.js'
import { listTeams } from '../../../client/client.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { useQuery } from '../../lib/query.js'
import { navigate, useSearch } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { count, humanize, moneyValue } from '../../lib/words.js'
import { NoAccess, Page, PageHeader } from '../../ui/page.js'
import { createForm, useMayCreate } from './FormActions.js'
import css from './forms.module.css'
import {
  addressProblem,
  definitionOf,
  type FlowFile,
  readFlowFile,
  STARTERS,
  type StarterKey,
  type StepWords,
  slugOf,
  stepsOf,
} from './starters.js'

type Choice = StarterKey | 'file'

export default function NewFormPage(): ReactNode {
  const mayCreate = useMayCreate()
  return mayCreate ? (
    <NewForm />
  ) : (
    <Page header={<PageHeader title="New form" parent={{ label: 'Forms', href: to.forms() }} />}>
      <NoAccess reason="Your access does not include new forms. An administrator can give it to you." />
    </Page>
  )
}

function NewForm(): ReactNode {
  const { me } = useSession()
  const { nameOf } = usePeople()
  const [search, change] = useSearch()
  const forms = useForms()
  const teams = useQuery(['teams'], listTeams, { staleMs: 60_000 })
  const taken = useMemo(() => (forms.data ?? []).map((form) => form.slug), [forms.data])
  const [title, setTitle] = useState('')
  const [address, setAddress] = useState<string | undefined>(undefined)
  const [second, setSecond] = useState(5_000)
  const [third, setThird] = useState(50_000)
  const [team, setTeam] = useState('')
  const [picked, setPicked] = useState<File | null>(null)
  const [read, setRead] = useState<FlowFile | { readonly error: string } | undefined>(undefined)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const [running, setRunning] = useState(false)
  const [tried, setTried] = useState(false)

  const from = search.get('from')
  const choice: Choice =
    from === 'file' ? 'file' : (STARTERS.find((one) => one.key === from)?.key ?? 'approval')
  const file = read !== undefined && 'definition' in read ? read : undefined
  const definition =
    choice === 'file' ? file?.definition : definitionOf(choice, { me: me.id, second, third, team })
  const slug = address ?? slugOf(title, taken)
  // Without a title the title is what is missing.
  const wrongAddress = addressProblem(slug, taken, tried && title.trim() !== '')
  const wrongLevels = choice === 'levels' && third <= second

  const nameTarget = (target: Readonly<Record<string, unknown>>): string => {
    if (target.starter !== undefined) return 'The requester'
    if (target['manager-of'] === 'starter') return 'The manager of the requester'
    if (target.user === me.id && choice !== 'file') return 'You, until you name somebody else'
    if (target.user !== undefined) return nameOf(String(target.user))
    return describeTarget(target)
  }

  const choose = async (chosen: File | null): Promise<void> => {
    setPicked(chosen)
    setProblem(undefined)
    if (chosen === null) {
      setRead(undefined)
      return
    }
    const answer = readFlowFile(chosen.name, await chosen.text())
    setRead(answer)
    if ('definition' in answer && title.trim() === '') setTitle(answer.title)
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setTried(true)
    if (running || title.trim() === '' || slug === '' || taken.includes(slug) || wrongLevels) return
    if (definition === undefined) return
    setRunning(true)
    setProblem(undefined)
    const refused = await createForm(slug, title.trim(), definition)
    setRunning(false)
    if (refused === undefined) navigate(to.editForm(slug))
    else setProblem(refused)
  }

  return (
    <Page header={<PageHeader title="New form" parent={{ label: 'Forms', href: to.forms() }} />}>
      <div className={css.create}>
        <form className={css.choices} onSubmit={(event) => void submit(event)} noValidate>
          <TextInput
            label="Title"
            value={title}
            onChange={setTitle}
            isRequired
            hasAutoFocus
            {...(tried && title.trim() === ''
              ? { status: { type: 'error' as const, message: 'Name the form.' } }
              : {})}
          />
          <TextInput
            label="Address"
            description="Part of every link to the form. It cannot change later."
            value={slug}
            onChange={(value) => setAddress(slugOf(value) + (/[-\s]$/.test(value) ? '-' : ''))}
            isRequired
            {...(wrongAddress === undefined
              ? {}
              : { status: { type: 'error' as const, message: wrongAddress } })}
          />
          <RadioList
            label="Start from"
            value={choice}
            onChange={(value: string) => change({ from: value })}
          >
            {STARTERS.map((starter) => (
              <RadioListItem
                key={starter.key}
                value={starter.key}
                label={starter.label}
                description={starter.description}
                align="first-line"
                {...{ 'data-starter': starter.key }}
              />
            ))}
            <RadioListItem
              value="file"
              label="Import a file"
              description="A form that was exported here or on another server."
              align="first-line"
              {...{ 'data-starter': 'file' }}
            />
          </RadioList>
          {choice === 'levels' ? (
            <fieldset className={css.options}>
              <legend>Approval levels</legend>
              <NumberInput
                label="Finance approves above"
                value={second}
                onChange={setSecond}
                min={0}
                step={1000}
                formatValue={(value) => moneyValue(value)}
                isWheelEnabled={false}
              />
              <NumberInput
                label="An executive approves above"
                value={third}
                onChange={setThird}
                min={0}
                step={1000}
                formatValue={(value) => moneyValue(value)}
                isWheelEnabled={false}
                {...(wrongLevels
                  ? {
                      status: {
                        type: 'error' as const,
                        message: 'This amount is higher than the one before it.',
                      },
                    }
                  : {})}
              />
            </fieldset>
          ) : null}
          {(choice === 'committee' || choice === 'intake') && (teams.data ?? []).length > 0 ? (
            <Selector
              label={choice === 'committee' ? 'Who votes' : 'Who sorts and does the work'}
              isOptional
              placeholder="Name them later"
              hasClear
              value={team === '' ? null : team}
              onChange={(value: string | null) => setTeam(value ?? '')}
              options={(teams.data ?? []).map((one) => ({
                value: one.name,
                label: `${humanize(one.name)} (${count(one.members.length, 'person', 'people')})`,
              }))}
              hasSearch={(teams.data ?? []).length > 8}
            />
          ) : null}
          {choice === 'file' ? (
            <FileInput
              label="File"
              description="A file that “Download definition” of a form gives."
              accept=".json,application/json"
              isRequired
              value={picked}
              onChange={(chosen) =>
                void choose(Array.isArray(chosen) ? (chosen[0] ?? null) : chosen)
              }
              {...(read !== undefined && 'error' in read
                ? { status: { type: 'error' as const, message: read.error } }
                : tried && picked === null
                  ? { status: { type: 'error' as const, message: 'Choose a file.' } }
                  : {})}
            />
          ) : null}
          {problem === undefined ? null : (
            <div role="alert">
              <Banner
                status="error"
                title="The form was not created"
                description={[problem.message, ...Object.values(problem.fields)]
                  .filter((text, index, all) => all.indexOf(text) === index)
                  .join(' ')}
              />
            </div>
          )}
          <div className={css.submit}>
            <Button label="Cancel" href={to.forms()} />
            <Button
              type="submit"
              label="Create form"
              variant="primary"
              isLoading={running}
              {...{ 'data-create-form': '' }}
            />
          </div>
        </form>
        <section className={css.outline} aria-label="Steps" aria-live="polite">
          <h2>Steps</h2>
          {definition === undefined ? (
            <p className={css.quiet}>Choose a file to see the steps that it holds.</p>
          ) : (
            <Outline steps={stepsOf(definition, nameTarget)} />
          )}
          {definition === undefined ? null : (
            <p className={css.quiet}>
              The builder opens next. Nobody can start a request before you publish the form.
            </p>
          )}
        </section>
      </div>
    </Page>
  )
}

function Outline({ steps }: { readonly steps: readonly StepWords[] }): ReactNode {
  return (
    <ol className={css.steps} data-outline={steps.length}>
      {steps.map((step, index) => (
        <li key={step.key} className={css.step}>
          <span className={css.mark} aria-hidden="true">
            {index + 1}
          </span>
          <div>
            <h3>{step.title}</h3>
            <p>{step.who}</p>
            {step.condition === undefined ? null : <p>{step.condition}</p>}
            {step.questions.length === 0 ? null : (
              <p className={css.quiet}>{`Fields: ${step.questions.join(', ')}`}</p>
            )}
            <p className={css.quiet}>{`Outcomes: ${step.outcomes.join(', ')}`}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}
