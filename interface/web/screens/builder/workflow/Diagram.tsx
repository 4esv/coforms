// WF-1, WF-2, S05: the workflow as a picture. The steps run down in their
// order; every outcome is a line with its name that ends where it leads. The
// lines of the selected step stand out, so a form with many returns stays
// readable. Everything in it is also a button in reading order, and the table
// view says the same in rows.

import { Icon } from '@astryxdesign/core/Icon'
import { type DragEvent, type KeyboardEvent, type ReactNode, type RefObject, useState } from 'react'
import { stepName } from '../../../../app/builder/edits.js'
import type { BuilderModel } from '../../../../app/builder/model.js'
import { list } from '../../../lib/conditions.js'
import { count } from '../../../lib/words.js'
import { AccessIcon, ConnectionIcon, PersonIcon, PlusIcon } from '../../../ui/icons.js'
import css from './diagram.module.css'
import {
  callName,
  callsOf,
  decisionWords,
  describeStep,
  escalationWords,
  isMany,
  type LabelledFields,
  partFacts,
  resultWords,
  skipWords,
  type TargetWords,
  targetsOf,
  timeWords,
  whoWords,
} from './facts.js'
import {
  ADD,
  END_HEIGHT,
  END_WIDTH,
  FACT,
  type Graph,
  HEAD,
  LABEL,
  layout,
  NODE_WIDTH,
  type NodePlace,
  PART,
  PARTS_IN_ROW,
  ROW,
} from './graph.js'
import type { Problem } from './problems.js'

interface Fact {
  readonly icon: ReactNode
  readonly words: string
  readonly tone?: 'error' | 'warning'
}

/** The lines of a step, from who acts to what goes out when it is over. */
export function factsOf(
  model: BuilderModel,
  index: number,
  words: TargetWords,
  problems: readonly Problem[]
): readonly Fact[] {
  const step = model.steps[index]
  if (step === undefined) return []
  const time = timeWords(step)
  const late = escalationWords(step, words)
  const calls = callsOf(step)
  const icon = (glyph: Parameters<typeof Icon>[0]['icon']): ReactNode => (
    <Icon icon={glyph} size="sm" color="inherit" />
  )
  const empty = index > 0 && step.parts.length === 0 && targetsOf(step).length === 0
  const own = problems.filter((entry) => entry.place === `step:${step.key}`)
  const worst = own[0]
  return [
    // With parts, the boxes under the facts say who acts (WF-6).
    ...(step.parts.length > 0
      ? []
      : [
          {
            icon: icon(PersonIcon),
            words: whoWords(step, index, words),
            ...(empty ? { tone: 'error' as const } : {}),
          },
        ]),
    index === 0
      ? {
          icon: icon('check'),
          words: count(step.fields.filter((f) => f.control !== 'static').length, 'field'),
        }
      : { icon: icon(AccessIcon), words: decisionWords(step) },
    ...(time === undefined ? [] : [{ icon: icon('clock'), words: time }]),
    ...(late === undefined ? [] : [{ icon: icon('warning'), words: late }]),
    ...(calls.length === 0
      ? []
      : [
          {
            icon: icon(ConnectionIcon),
            words: `Then calls ${list(calls.map((call) => callName(call.operation)))}`,
          },
        ]),
    ...(worst === undefined || empty
      ? []
      : [
          {
            icon: icon('warning'),
            words: own.length > 1 ? count(own.length, 'problem') : worst.words,
            tone: worst.level,
          },
        ]),
  ]
}

export interface DiagramProps {
  readonly model: BuilderModel
  readonly fields: LabelledFields
  readonly words: TargetWords
  readonly problems: readonly Problem[]
  readonly selected: string
  readonly zoom: number
  readonly canBuild: boolean
  /** Who may submit, in words; undefined when this person may not read it. */
  readonly starters: string | undefined
  readonly onSelect: (key: string) => void
  /** Enter on a step: go on in its settings. */
  readonly onOpen: () => void
  readonly onAdd: (at: number) => void
  readonly onMove: (key: string, to: number) => void
  readonly onRemove: (key: string) => void
  /** Who else is at a step. */
  readonly here: (step: string) => ReactNode
  readonly canvas: RefObject<HTMLDivElement | null>
}

/** The size of the diagram, to fit it into the region. */
export function graphOf(props: Pick<DiagramProps, 'model' | 'words' | 'problems'>): Graph {
  return layout(
    props.model,
    (index) => factsOf(props.model, index, props.words, props.problems).length
  )
}

export function Diagram(props: DiagramProps & { readonly graph: Graph }): ReactNode {
  const { model, graph, selected, zoom, onSelect } = props
  const [dragged, setDragged] = useState<string | undefined>(undefined)
  const [over, setOver] = useState<number | undefined>(undefined)

  const focus = (key: string): void => {
    onSelect(key)
    props.canvas.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(key)}"]`)?.focus()
  }
  const keyed = (event: KeyboardEvent, index: number): void => {
    const step = model.steps[index]
    if (step === undefined || event.metaKey || event.ctrlKey) return
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (by !== 0) {
      event.preventDefault()
      if (event.altKey) {
        const to = index + by
        if (props.canBuild && index > 0 && to > 0 && to < model.steps.length)
          props.onMove(step.key, to)
        return
      }
      const next = model.steps[index + by]
      if (next !== undefined) focus(next.key)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      onSelect(step.key)
      props.onOpen()
    } else if (event.key === 'Delete' && props.canBuild && index > 0) {
      props.onRemove(step.key)
    }
  }
  const drop = (at: number): void => {
    const from = model.steps.findIndex((step) => step.key === dragged)
    setDragged(undefined)
    setOver(undefined)
    if (dragged === undefined || from === -1) return
    props.onMove(dragged, at > from ? at - 1 : at)
  }
  const gapDrop = (at: number): object =>
    dragged === undefined
      ? {}
      : {
          onDragOver: (event: DragEvent) => {
            event.preventDefault()
            setOver(at)
          },
          onDragLeave: () => setOver(undefined),
          onDrop: (event: DragEvent) => {
            event.preventDefault()
            drop(at)
          },
        }

  const shown = [...graph.edges].sort(
    (a, b) => Number(a.steps.includes(selected)) - Number(b.steps.includes(selected))
  )
  return (
    <div
      className={css.sized}
      style={{ inlineSize: graph.width * zoom, blockSize: graph.height * zoom }}
    >
      <div
        className={css.diagram}
        data-diagram=""
        style={{ inlineSize: graph.width, blockSize: graph.height, transform: `scale(${zoom})` }}
      >
        <svg className={css.lines} width={graph.width} height={graph.height} aria-hidden="true">
          <defs>
            {['off', 'on'].map((state) => (
              <marker
                key={state}
                id={`arrow-${state}`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="8"
                markerHeight="8"
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path
                  d="M0.5 0.5 7.5 4 0.5 7.5z"
                  className={css.head}
                  data-on={state === 'on' ? '' : undefined}
                />
              </marker>
            ))}
          </defs>
          {shown.map((edge) => {
            const on = edge.steps.includes(selected)
            return (
              <path
                key={edge.id}
                d={edge.path}
                className={css.line}
                data-kind={edge.kind}
                data-on={on ? '' : undefined}
                {...(edge.arrow ? { markerEnd: `url(#arrow-${on ? 'on' : 'off'})` } : {})}
              />
            )
          })}
        </svg>
        <div
          className={css.pill}
          style={{
            insetInlineStart: graph.center,
            insetBlockStart: graph.start.y,
            blockSize: graph.start.height,
          }}
          title={props.starters}
        >
          <span className="truncate">
            {props.starters === undefined ? 'Request submitted' : `Submitted by ${props.starters}`}
          </span>
        </div>
        <ol className={css.steps} aria-label="Steps of the workflow">
          {graph.nodes.map((node) => (
            <li key={node.key}>
              <Node
                {...props}
                node={node}
                skipWidth={graph.skipWidth}
                onKeyDown={(event) => keyed(event, node.index)}
                dragging={dragged === node.key}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', node.key)
                  setDragged(node.key)
                }}
                onDragEnd={() => {
                  setDragged(undefined)
                  setOver(undefined)
                }}
              />
              {node.onward.length > 0 ? (
                <span
                  className={css.onward}
                  data-on={node.key === selected ? '' : undefined}
                  style={{
                    insetInlineStart: graph.center,
                    insetBlockStart: node.y + node.height + LABEL,
                  }}
                >
                  {list(
                    node.onward.map((entry) => entry.label),
                    'or'
                  )}
                </span>
              ) : null}
              {props.canBuild ? (
                <span
                  className={css.gap}
                  data-over={over === node.index + 1 ? '' : undefined}
                  data-dropping={dragged === undefined ? undefined : ''}
                  style={{
                    insetInlineStart: node.x,
                    inlineSize: NODE_WIDTH,
                    insetBlockStart: node.y + node.height + ADD,
                  }}
                  {...gapDrop(node.index + 1)}
                >
                  <button
                    type="button"
                    className={css.addStep}
                    data-add-step={node.index + 1}
                    aria-label={`Add a step after ${stepName(model.steps[node.index] ?? node)}`}
                    title="Add a step here"
                    onClick={() => props.onAdd(node.index + 1)}
                  >
                    <Icon icon={PlusIcon} size="xsm" color="inherit" />
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ol>
        {graph.ends.map((end) => (
          <div
            key={end.id}
            className={css.end}
            data-on={end.step === selected ? '' : undefined}
            style={{
              insetInlineStart: end.x,
              insetBlockStart: end.y - END_HEIGHT / 2,
              inlineSize: END_WIDTH,
              blockSize: END_HEIGHT,
            }}
            title={`The request ends as ${resultWords(end.result)}`}
          >
            <span className="truncate">Ends as {resultWords(end.result)}</span>
          </div>
        ))}
        <div
          className={css.pill}
          style={{
            insetInlineStart: graph.center,
            insetBlockStart: graph.finish.y,
            blockSize: graph.finish.height,
          }}
        >
          Completed
        </div>
      </div>
    </div>
  )
}

function Node(
  props: DiagramProps & {
    readonly node: NodePlace
    readonly skipWidth: number
    readonly dragging: boolean
    readonly onKeyDown: (event: KeyboardEvent) => void
    readonly onDragStart: (event: DragEvent) => void
    readonly onDragEnd: () => void
  }
): ReactNode {
  const { node, model, words, fields, problems, selected } = props
  const step = model.steps[node.index]
  if (step === undefined) return null
  const facts = factsOf(model, node.index, words, problems)
  const skip = node.skipped ? skipWords(step, fields) : undefined
  const on = selected === node.key
  const many = targetsOf(step).some(isMany)
  const parts = partFacts(step, words, fields)
  return (
    <>
      {skip === undefined ? null : (
        <p
          className={css.skip}
          data-on={on ? '' : undefined}
          style={{
            insetInlineStart: node.x - 24 - 12 - props.skipWidth,
            inlineSize: props.skipWidth,
            insetBlockStart: node.y,
            blockSize: node.height,
          }}
          title={`Skipped when ${skip}`}
        >
          <span>
            <strong>Skipped when</strong> {skip}
          </span>
        </p>
      )}
      <button
        type="button"
        className={css.node}
        data-node={node.key}
        data-place={`step:${node.key}`}
        data-many={many ? '' : undefined}
        data-dragging={props.dragging ? '' : undefined}
        aria-pressed={on}
        aria-label={[
          describeStep(model, node.index, words, fields),
          ...problems.filter(({ place }) => place === `step:${node.key}`).map((one) => one.words),
        ].join('. ')}
        aria-keyshortcuts="ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Enter Delete"
        style={{
          insetInlineStart: node.x,
          insetBlockStart: node.y,
          inlineSize: NODE_WIDTH,
          blockSize: node.height,
        }}
        draggable={props.canBuild && node.index > 0}
        onDragStart={props.onDragStart}
        onDragEnd={props.onDragEnd}
        onClick={() => props.onSelect(node.key)}
        onDoubleClick={props.onOpen}
        onKeyDown={props.onKeyDown}
      >
        <span className={css.name} style={{ blockSize: HEAD }}>
          <span className={css.number}>{node.index + 1}</span>
          <span className="truncate">{stepName(step)}</span>
          {props.here(node.key)}
        </span>
        <span className={css.facts}>
          {facts.map((fact) => (
            <span
              key={fact.words}
              className={css.fact}
              data-tone={fact.tone}
              style={{ blockSize: FACT }}
              title={fact.words}
            >
              <span className={css.factIcon}>{fact.icon}</span>
              <span className="truncate">{fact.words}</span>
            </span>
          ))}
        </span>
        {parts.length === 0 ? null : (
          <span
            className={css.parts}
            style={{ gridTemplateColumns: `repeat(${Math.min(parts.length, PARTS_IN_ROW)}, 1fr)` }}
          >
            {parts.map((part) => (
              <span
                key={part.key}
                className={css.part}
                data-part={part.key}
                data-tone={part.empty ? 'error' : undefined}
                data-maybe={part.skip === undefined ? undefined : ''}
                style={{ blockSize: PART - 6 }}
                title={[
                  `${part.name}: ${part.who}`,
                  part.rule,
                  part.skip === undefined ? '' : `Not needed when ${part.skip}`,
                ]
                  .filter((line) => line !== '')
                  .join('. ')}
              >
                <span className="truncate">{part.name}</span>
                <span className={`truncate ${css.partWho}`}>{part.who}</span>
              </span>
            ))}
          </span>
        )}
        {node.rows.map(({ facts: outcome }) => (
          <span
            key={outcome.outcome}
            className={css.outcome}
            data-outcome-row={outcome.outcome}
            data-tone={outcome.way.kind === 'lost' ? 'error' : undefined}
            style={{ blockSize: ROW }}
          >
            <span className="truncate">{outcome.label}</span>
            <span className={css.outcomeNote}>
              {outcome.way.kind === 'lost'
                ? 'leads nowhere'
                : outcome.way.kind === 'any-earlier'
                  ? 'to an earlier step'
                  : outcome.comment
                    ? 'comment required'
                    : ''}
            </span>
          </span>
        ))}
      </button>
    </>
  )
}
