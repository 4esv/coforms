// WF-1, WF-2, S05: the workflow of a form. The picture in the middle, the
// settings of the selected step at the end, and what still stops a publication
// below. A phone and whoever prefers rows get the same as a table.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { moveStep, stepName } from '../../../../app/builder/edits.js'
import { list } from '../../../lib/conditions.js'
import { problemOf } from '../../../lib/errors.js'
import { useSearch } from '../../../lib/router.js'
import { useShortcut } from '../../../lib/shortcuts.js'
import { count, fieldWords } from '../../../lib/words.js'
import { SideSheet } from '../../../ui/dialogs.js'
import { PlusIcon } from '../../../ui/icons.js'
import { usePhone } from '../../../ui/table.js'
import { Here, Split } from '../frame/parts.js'
import { useBuilder } from '../state/builder.js'
import { partsOf } from '../state/places.js'
import { token } from '../state/shared.js'
import { addStepAt, orderAfter, removeWithFields } from './acts.js'
import { Diagram, graphOf } from './Diagram.js'
import { labelOfOutcome } from './facts.js'
import { useWorkflowPeople } from './people.js'
import { type Problem, workflowProblems } from './problems.js'
import { StepInspector } from './StepInspector.js'
import { StepTable } from './StepTable.js'
import css from './workflow.module.css'

const ZOOMS = [0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.5]

export default function WorkflowTab(): ReactNode {
  const builder = useBuilder()
  const phone = usePhone()
  const { model, definition, step, may, slug } = builder
  const people = useWorkflowPeople(builder)
  const fields = useMemo(() => fieldWords(definition), [definition])
  const problems = useMemo(() => workflowProblems(model, people), [model, people])
  const [search, change] = useSearch()
  const table = phone || search.get('view') === 'table'
  const [sheet, setSheet] = useState(false)
  const [naming, setNaming] = useState(0)
  const [failed, setFailed] = useState<string | undefined>(undefined)

  // A link can name a step: from a problem, a test or somebody else.
  const wanted = search.get('step')
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the address names a step
  useEffect(() => {
    if (wanted === null || !model.steps.some((entry) => entry.key === wanted)) return
    builder.select(wanted)
    if (phone) setSheet(true)
  }, [wanted])

  const select = (key: string): void => {
    builder.select(key)
    if (phone) setSheet(true)
  }
  const add = (at: number): void => {
    let key = ''
    builder.edit(`steps/add ${token()}`, (next) => {
      key = addStepAt(next, at, 'Approval', token())
    })
    if (key === '') return
    select(key)
    setNaming((count) => count + 1)
  }
  const move = (key: string, to: number): void => {
    const turned = orderAfter(model, key, to)
    builder.edit('steps/order', (next) => moveStep(next, key, to))
    if (turned.length > 0) {
      builder.say(`An outcome of ${list([...new Set(turned)])} now leads the other way`, {
        undo: true,
      })
    }
  }
  const remove = (key: string): void => {
    const at = model.steps.findIndex((entry) => entry.key === key)
    const held = model.steps[at]
    if (held === undefined || at === 0) return
    let gone = 0
    builder.edit('steps/remove', (next) => {
      gone = removeWithFields(next, key)
    })
    builder.select(model.steps[at - 1]?.key ?? key)
    builder.say(
      `${stepName(held)} deleted${gone === 0 ? '' : `, with ${count(gone, 'field')} that only it asked`}`,
      { undo: true }
    )
  }
  const own = people.missing.filter((grant) => grant.step === step.key)
  const inspector = (
    <StepInspector
      fields={fields}
      people={people}
      starters={people.starters}
      missing={[...new Set(own.map((grant) => labelOfOutcome(step, grant.outcome)))]}
      onGive={async () => {
        try {
          await people.give(own)
          setFailed(undefined)
        } catch (error: unknown) {
          setFailed(problemOf(error).message)
        }
      }}
      focusName={naming}
      onRenamed={(key) => builder.select(key)}
      onMove={move}
      onRemove={remove}
    />
  )

  const toolbar = (
    <div className={css.toolbar} role="toolbar" aria-label="Workflow">
      {phone ? null : (
        <SegmentedControl
          label="Show the workflow as"
          size="sm"
          value={table ? 'table' : 'diagram'}
          onChange={(value) => change({ view: value === 'table' ? 'table' : null })}
        >
          <SegmentedControlItem value="diagram" label="Diagram" />
          <SegmentedControlItem value="table" label="Table" />
        </SegmentedControl>
      )}
      {may.build ? (
        <Button
          label="Add step"
          size="sm"
          variant="ghost"
          icon={<Icon icon={PlusIcon} size="sm" />}
          data-add-step-last=""
          onClick={() => add(model.steps.length)}
        />
      ) : null}
    </div>
  )
  const middle = table ? (
    <>
      {toolbar}
      <StepTable
        model={model}
        fields={fields}
        words={people.words}
        problems={problems}
        selected={step.key}
        href={(key) =>
          `/forms/${encodeURIComponent(slug)}/edit/workflow?view=table&step=${encodeURIComponent(key)}`
        }
        onSelect={select}
      />
    </>
  ) : (
    <Canvas
      toolbar={toolbar}
      model={model}
      fields={fields}
      words={people.words}
      problems={problems}
      selected={step.key}
      canBuild={may.build}
      starters={people.starters}
      onSelect={select}
      onOpen={() => setNaming((held) => held + 1)}
      onAdd={add}
      onMove={move}
      onRemove={remove}
    />
  )
  return (
    <Split
      id="workflow"
      endLabel={`Settings of ${stepName(step)}`}
      {...(phone ? {} : { end: inspector })}
    >
      {failed === undefined ? null : (
        <Banner
          status="error"
          container="section"
          title={failed}
          isDismissable
          onDismiss={() => setFailed(undefined)}
        />
      )}
      {middle}
      <ProblemBar problems={problems} onOpen={(key) => select(key)} />
      {phone ? (
        <SideSheet
          open={sheet}
          title={stepName(step)}
          onClose={() => {
            setSheet(false)
            change({ step: null })
          }}
        >
          {inspector}
        </SideSheet>
      ) : null}
    </Split>
  )
}

type CanvasProps = Omit<Parameters<typeof Diagram>[0], 'graph' | 'zoom' | 'canvas' | 'here'> & {
  readonly toolbar: ReactNode
}

/** The diagram in its region: how large it is, and what of it one sees. */
function Canvas(props: CanvasProps): ReactNode {
  const { toolbar, ...rest } = props
  const { model, words, problems, selected } = rest
  const canvas = useRef<HTMLDivElement>(null)
  const graph = useMemo(() => graphOf({ model, words, problems }), [model, words, problems])
  const [zoom, setZoom] = useState<number | undefined>(undefined)
  const size = useRef(graph)
  size.current = graph

  const fitTo = useCallback((whole: boolean): void => {
    const region = canvas.current
    if (region === null) return
    const wide = (region.clientWidth - 16) / size.current.width
    const high = (region.clientHeight - 16) / size.current.height
    setZoom(Math.max(0.3, Math.min(1, whole ? Math.min(wide, high) : wide)))
  }, [])
  // The width decides at first: every line is in view and the text can be read.
  useEffect(() => fitTo(false), [fitTo])
  const at = zoom ?? 1
  const by = (direction: 1 | -1): void => {
    const next =
      direction === 1
        ? ZOOMS.find((value) => value > at + 0.01)
        : ZOOMS.findLast((value) => value < at - 0.01)
    if (next !== undefined) setZoom(next)
  }
  // A step that was chosen elsewhere comes into view.
  useEffect(() => {
    canvas.current
      ?.querySelector(`[data-node="${CSS.escape(selected)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])
  const group = 'Workflow'
  useShortcut({ keys: '+', label: 'Zoom in', group }, () => by(1))
  useShortcut({ keys: '-', label: 'Zoom out', group }, () => by(-1))
  useShortcut({ keys: '0', label: 'Zoom to fit', group }, () => fitTo(true))
  useShortcut(
    { keys: 'a', label: 'Add a step after the selected one', group },
    () => props.onAdd(model.steps.findIndex((step) => step.key === selected) + 1),
    { when: props.canBuild }
  )
  return (
    <>
      <div className={css.bar}>
        {toolbar}
        <div className={css.zoom} role="toolbar" aria-label="Zoom">
          <IconButton
            label="Zoom out"
            size="sm"
            variant="ghost"
            icon={<span aria-hidden="true">−</span>}
            onClick={() => by(-1)}
          />
          <span className={css.percent} role="status">
            {Math.round(at * 100)} %
          </span>
          <IconButton
            label="Zoom in"
            size="sm"
            variant="ghost"
            icon={<span aria-hidden="true">+</span>}
            onClick={() => by(1)}
          />
          <Button
            label="Fit"
            size="sm"
            variant="ghost"
            tooltip="Show the whole workflow"
            onClick={() => fitTo(true)}
          />
        </div>
      </div>
      <div ref={canvas} className={css.canvas} data-workflow="">
        {zoom === undefined ? null : (
          <Diagram
            {...rest}
            graph={graph}
            zoom={at}
            canvas={canvas}
            here={(key) => <Here place={`step:${key}`} inside />}
          />
        )}
      </div>
    </>
  )
}

/** What stops a publication, and what could surprise people, each with the way to its step. */
export function ProblemBar(props: {
  readonly problems: readonly Problem[]
  readonly onOpen: (step: string) => void
}): ReactNode {
  const { problems } = props
  const [open, setOpen] = useState(false)
  if (problems.length === 0) return null
  const errors = problems.filter((entry) => entry.level === 'error').length
  const words = [
    ...(errors > 0
      ? [`${count(errors, 'problem')} ${errors === 1 ? 'stops' : 'stop'} a publication`]
      : []),
    ...(problems.length > errors ? [count(problems.length - errors, 'warning')] : []),
  ].join(', ')
  return (
    <section
      className={css.problems}
      aria-label="Problems"
      data-workflow-problems={problems.length}
    >
      <button
        type="button"
        className={css.problemHead}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon
          icon={errors > 0 ? 'error' : 'warning'}
          size="sm"
          color={errors > 0 ? 'error' : 'warning'}
        />
        <span>{words}</span>
        <span className={css.chevron} data-open={open ? '' : undefined}>
          <Icon icon="chevronDown" size="sm" color="secondary" />
        </span>
      </button>
      {open ? (
        <ul>
          {problems.map((entry) => (
            <li key={`${entry.place} ${entry.words}`}>
              <button type="button" onClick={() => props.onOpen(partsOf(entry.place).step ?? '')}>
                <Icon
                  icon={entry.level === 'error' ? 'error' : 'warning'}
                  size="sm"
                  color={entry.level}
                />
                <span>
                  <span className="sr-only">
                    {entry.level === 'error' ? 'Problem: ' : 'Warning: '}
                  </span>
                  {entry.words}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
