// DF-2, DF-6, AC-4, VT-6, RT-6: publish a draft. The dialog says what changes
// for the people who use the form, what could stop working, what happens to the
// requests that are open, and who may submit it. The server decides (A9), and
// its refusal stands where the button was pressed.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo, useState } from 'react'
import { listInstances, publishFlow, readFlow, readFlowDiff } from '../../../../client/client.js'
import { to } from '../../../lib/addresses.js'
import { Problem, problemOf } from '../../../lib/errors.js'
import { changedRequest } from '../../../lib/intents.js'
import { invalidate, useQuery } from '../../../lib/query.js'
import { navigate } from '../../../lib/router.js'
import { count } from '../../../lib/words.js'
import { ActionDialog } from '../../../ui/dialogs.js'
import { TextSkeleton } from '../../../ui/page.js'
import { useBuilder } from '../state/builder.js'
import { partsOf } from '../state/places.js'
import { type FormProblem, tabOfProblem } from '../state/problems.js'
import { missingWords, useWorkflowPeople } from '../workflow/people.js'
import { allProblems } from '../workflow/problems.js'
import { ChangeList } from './ChangeList.js'
import { sentencesOf } from './changes.js'
import css from './publish.module.css'

/** What is wrong, and the way to it: a person who reads it here has to find it there. */
function ProblemLine(props: {
  readonly problem: FormProblem
  readonly onOpen: () => void
}): ReactNode {
  return (
    <li className={css.problem}>
      <span>{props.problem.words}</span>
      <Button
        label="Show"
        aria-label={`Show where: ${props.problem.words}`}
        size="sm"
        variant="ghost"
        data-show-problem={props.problem.place}
        onClick={props.onOpen}
      />
    </li>
  )
}

export default function PublishDialog({ onClose }: { readonly onClose: () => void }): ReactNode {
  const builder = useBuilder()
  const { slug, publishedVersion, definition, model, may, nameOf } = builder
  const people = useWorkflowPeople(builder)
  const targetWords = people.words
  const next = (publishedVersion ?? 0) + 1
  const [starter, setStarter] = useState<string | undefined>(undefined)
  const [give, setGive] = useState(true)

  // The draft that the server holds is what gets published, so it is saved first.
  const changes = useQuery(
    publishedVersion === undefined
      ? null
      : ['forms', slug, 'publish', builder.draftVersion, String(builder.save.at)],
    async () => {
      const [diff, live] = await Promise.all([
        builder.flush().then(() => readFlowDiff(slug, String(publishedVersion), 'draft')),
        readFlow(slug, publishedVersion),
      ])
      return { diff, live }
    },
    { staleMs: 0, keep: true }
  )
  const open = useQuery(
    publishedVersion === undefined ? null : ['forms', slug, 'open'],
    async () => {
      const list = await listInstances(
        slug,
        undefined,
        'waiting',
        undefined,
        undefined,
        undefined,
        undefined,
        1
      )
      return list.total
    }
  )
  const sentences = useMemo(
    () =>
      changes.data === undefined
        ? undefined
        : sentencesOf(
            changes.data.diff.changes,
            changes.data.live.definition,
            definition,
            targetWords
          ),
    [changes.data, definition, targetWords]
  )
  const problems = allProblems(model, people)
  const errors = problems.filter((entry) => entry.level === 'error')
  const warnings = problems.filter((entry) => entry.level === 'warning')
  const missing = people.missing
  const asksStarter = people.grants !== undefined && people.starterIds.length === 0

  /** Leave the dialog for the place where the problem is. */
  const goTo = (entry: FormProblem): void => {
    const { step, field } = partsOf(entry.place)
    if (step !== undefined) builder.select(step, field === undefined ? [] : [field])
    navigate(to.editForm(slug, tabOfProblem(entry)))
    onClose()
  }

  const publish = async (): Promise<Problem | undefined> => {
    if (!(await builder.flush())) {
      return new Problem('refused', 'The last changes are not saved, so nothing was published.')
    }
    try {
      await publishFlow({ version: builder.draftVersion }, slug)
    } catch (error: unknown) {
      return problemOf(error)
    }
    // It is live from here on. What follows can fail by itself, and says so.
    let after = ''
    try {
      if (starter !== undefined) await people.letStart(starter)
      if (give && missing.length > 0 && may.grant) await people.give(missing)
    } catch (error: unknown) {
      after = ` The permissions were not given: ${problemOf(error).message}`
    }
    await builder.reload()
    invalidate('forms')
    changedRequest()
    builder.say(`Version ${next} is live.${after}`)
    return undefined
  }
  return (
    <ActionDialog
      open
      title={`Publish version ${next}`}
      width={680}
      onClose={onClose}
      action={{
        label: `Publish version ${next}`,
        onAction: publish,
        disabled: errors.length > 0 || (publishedVersion !== undefined && sentences === undefined),
      }}
    >
      <div className={css.dialog} data-publish-dialog="">
        {errors.length === 0 ? null : (
          <Banner
            status="error"
            title={`${count(errors.length, 'problem')} ${errors.length === 1 ? 'stops' : 'stop'} the publication`}
            collapsible={{ defaultIsOpen: true }}
          >
            <ul className={css.plain}>
              {errors.map((entry) => (
                <ProblemLine
                  key={`${entry.place} ${entry.words}`}
                  problem={entry}
                  onOpen={() => goTo(entry)}
                />
              ))}
            </ul>
          </Banner>
        )}
        {warnings.length === 0 ? null : (
          <Banner
            status="warning"
            title={count(warnings.length, 'warning')}
            collapsible={{ defaultIsOpen: warnings.length < 4 }}
          >
            <ul className={css.plain}>
              {warnings.map((entry) => (
                <ProblemLine
                  key={`${entry.place} ${entry.words}`}
                  problem={entry}
                  onOpen={() => goTo(entry)}
                />
              ))}
            </ul>
          </Banner>
        )}
        <section>
          <h3>
            {publishedVersion === undefined
              ? 'What goes live'
              : `Changes since version ${publishedVersion}`}
          </h3>
          {publishedVersion === undefined ? (
            <p>
              The first version, with {count(model.steps.length, 'step')} and{' '}
              {count(
                new Set(model.steps.flatMap((step) => step.fields.map((field) => field.key))).size,
                'field'
              )}
              .
            </p>
          ) : sentences === undefined ? (
            changes.problem === undefined ? (
              <TextSkeleton lines={4} />
            ) : (
              <Banner
                status="error"
                title={`The changes did not load: ${changes.problem.message}`}
              />
            )
          ) : (
            <ChangeList sentences={sentences} nameOf={nameOf} />
          )}
        </section>
        {publishedVersion === undefined ? null : (
          <section>
            <h3>Requests</h3>
            <p data-publish-open={open.data}>
              {open.data === undefined
                ? `Open requests stay on the version they were submitted with.`
                : open.data === 0
                  ? 'No request is open.'
                  : `${count(open.data, 'open request')} ${open.data === 1 ? 'stays' : 'stay'} on ${open.data === 1 ? 'its' : 'their'} version and ${open.data === 1 ? 'finishes' : 'finish'} there.`}{' '}
              Drafts move to version {next} and keep their answers. New requests use version {next}.
            </p>
          </section>
        )}
        {people.grants === undefined ? null : (
          <section>
            <h3>Access</h3>
            {asksStarter ? (
              <Selector
                label="Who can submit it"
                description="Without a choice only people who may build the form can submit it."
                placeholder="Choose a team, a group or a person"
                hasSearch
                hasClear
                value={starter ?? null}
                options={[
                  ...builder.directory.groups,
                  ...builder.directory.teams,
                  ...builder.directory.users,
                ].map((entry) => ({ value: entry.target, label: targetWords(entry.target) }))}
                onChange={(value: string | null) => setStarter(value ?? undefined)}
              />
            ) : (
              <p>It can be submitted by {people.starters}.</p>
            )}
            {missing.length === 0 ? null : may.grant ? (
              <div className={css.give}>
                <CheckboxInput
                  label="Give these people permission to decide"
                  value={give}
                  onChange={(on) => setGive(on)}
                />
                <ul className={css.plain}>
                  {missingWords(missing, targetWords).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <Banner
                status="warning"
                title="Some assignees have no permission to decide"
                description={`Somebody who manages access has to allow it. ${missingWords(missing, targetWords).join('. ')}`}
              />
            )}
          </section>
        )}
      </div>
    </ActionDialog>
  )
}
