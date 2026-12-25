// WF-1, WF-2, S05: where everything of the workflow diagram stands. The steps
// run down the middle in their order. A skip passes a step at the start side
// with its condition, an end stands beside the outcome that leads to it, and a
// jump or a return runs in a track of its own at the end side. Pure arithmetic
// over whole pixels, so the lines meet the boxes exactly at every zoom.

import type { BuilderModel } from '../../../../app/builder/model.js'
import { type OutcomeFacts, outcomesOf, type Way } from './facts.js'

export const NODE_WIDTH = 336
export const HEAD = 44
export const FACT = 24
export const FACTS_PAD = 12
export const ROW = 30
/** The parts of a step stand side by side in it, this many in a row (WF-6). */
export const PARTS_IN_ROW = 3
export const PART = 46
/** Under the last row of parts. */
export const PARTS_PAD = 8
export const partsHeight = (count: number): number =>
  count === 0 ? 0 : Math.ceil(count / PARTS_IN_ROW) * PART + PARTS_PAD
/** Between two steps: room for the join of a skip, the outcomes that go on, and "Add step". */
export const GAP = 96
export const END_WIDTH = 156
export const END_HEIGHT = 24
const PILL = 32
const EDGE = 24
const SKIP_WIDTH = 216
/** How far a skip runs beside the step it passes. */
const BYPASS = 24
const TO_ENDS = 40
const TRACK = 20
const RADIUS = 6
/** Where a line from a track enters a step: beside its name. */
const ENTRY = HEAD / 2
/** Below a step: where a skip joins again, the label of the way on, and the place to add a step. */
export const JOIN = 14
export const LABEL = 38
export const ADD = 64
export const LEAVE = GAP - 14

export type EdgeKind = 'next' | 'skip' | 'end' | 'forward' | 'back'

export interface Edge {
  readonly id: string
  readonly kind: EdgeKind
  readonly path: string
  /** The steps it touches: it stands out while one of them is selected. */
  readonly steps: readonly string[]
  readonly arrow: boolean
}

export interface RowPlace {
  readonly facts: OutcomeFacts
  /** The middle of the row, from the top of the diagram. */
  readonly y: number
}

export interface NodePlace {
  readonly key: string
  readonly index: number
  readonly x: number
  readonly y: number
  readonly height: number
  readonly facts: number
  /** The outcomes that do not go on to the next step, each on a row of its own. */
  readonly rows: readonly RowPlace[]
  /** The outcomes that go on, on the line below. */
  readonly onward: readonly OutcomeFacts[]
  readonly skipped: boolean
}

export interface EndPlace {
  readonly id: string
  readonly step: string
  readonly x: number
  readonly y: number
  readonly result: string
}

export interface Graph {
  readonly width: number
  readonly height: number
  /** The middle of the steps. */
  readonly center: number
  readonly start: { readonly y: number; readonly height: number }
  readonly finish: { readonly y: number; readonly height: number }
  readonly nodes: readonly NodePlace[]
  readonly ends: readonly EndPlace[]
  readonly edges: readonly Edge[]
  /** The room for the sentence of a skip. */
  readonly skipWidth: number
}

type Point = readonly [x: number, y: number]

/** A line of right angles with round corners. */
export function lineOf(points: readonly Point[]): string {
  const [first, ...rest] = points
  if (first === undefined) return ''
  let path = `M${first[0]} ${first[1]}`
  rest.forEach((point, index) => {
    const before = points[index] as Point
    const after = rest[index + 1]
    if (after === undefined) {
      path += `L${point[0]} ${point[1]}`
      return
    }
    const length = (a: Point, b: Point): number => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
    const radius = Math.min(RADIUS, length(before, point) / 2, length(point, after) / 2)
    const toward = (from: Point, to: Point): Point => [
      from[0] + Math.sign(to[0] - from[0]) * radius,
      from[1] + Math.sign(to[1] - from[1]) * radius,
    ]
    const enter = toward(point, before)
    const leave = toward(point, after)
    path += `L${enter[0]} ${enter[1]}Q${point[0]} ${point[1]} ${leave[0]} ${leave[1]}`
  })
  return path
}

/** A run in a track: from its rows to the steps it leads to. */
interface Run {
  readonly id: string
  readonly kind: 'forward' | 'back'
  readonly from: { readonly step: string; readonly y: number }[]
  readonly to: { readonly step: string; readonly y: number }[]
}

/**
 * Lay the workflow out. `factsOf` says how many lines of facts a step has, so
 * the height of a step is known before it is drawn.
 */
export function layout(model: BuilderModel, factsOf: (index: number) => number): Graph {
  const all = model.steps.map((_, index) => (index === 0 ? [] : outcomesOf(model, index)))
  const hasSkip = model.steps.some((step, index) => index > 0 && step.skipWhen !== undefined)
  const hasEnd = all.some((list) => list.some((entry) => entry.way.kind === 'end'))
  const skipWidth = SKIP_WIDTH
  const x = EDGE + (hasSkip ? skipWidth + 12 + BYPASS : 0)
  const center = x + NODE_WIDTH / 2
  const right = x + NODE_WIDTH
  const endsAt = right + TO_ENDS

  const start = { y: EDGE, height: PILL }
  let y = EDGE + PILL + 40
  const nodes: NodePlace[] = []
  model.steps.forEach((step, index) => {
    const facts = factsOf(index)
    const list = all[index] ?? []
    const onward = list.filter((entry) => entry.way.kind === 'next')
    const own = list.filter((entry) => entry.way.kind !== 'next')
    const top = HEAD + facts * FACT + FACTS_PAD + partsHeight(step.parts.length)
    const height = top + own.length * ROW
    nodes.push({
      key: step.key,
      index,
      x,
      y,
      height,
      facts,
      rows: own.map((entry, at) => ({ facts: entry, y: y + top + at * ROW + ROW / 2 })),
      onward,
      skipped: index > 0 && step.skipWhen !== undefined,
    })
    y += height + GAP
  })
  const last = nodes.at(-1)
  const finish = { y, height: PILL }

  const edges: Edge[] = []
  const ends: EndPlace[] = []
  const first = nodes[0]
  if (first !== undefined) {
    edges.push({
      id: 'start',
      kind: 'next',
      path: lineOf([
        [center, start.y + start.height],
        [center, first.y],
      ]),
      steps: [first.key],
      arrow: true,
    })
  }
  nodes.forEach((node, index) => {
    const below = nodes[index + 1]
    const bottom = node.y + node.height
    const until = below?.y ?? finish.y
    // The request form is submitted, so it always goes on.
    if (index === 0 || node.onward.length > 0 || node.skipped) {
      edges.push({
        id: `next ${node.key}`,
        kind: 'next',
        path: lineOf([
          [center, index === 0 || node.onward.length > 0 ? bottom : bottom + JOIN],
          [center, until],
        ]),
        steps: [node.key],
        arrow: true,
      })
    }
    if (node.skipped) {
      const beside = x - BYPASS
      edges.push({
        id: `skip ${node.key}`,
        kind: 'skip',
        path: lineOf([
          [center, node.y - (GAP - LEAVE)],
          [beside, node.y - (GAP - LEAVE)],
          [beside, bottom + JOIN],
          [center, bottom + JOIN],
        ]),
        steps: [node.key],
        arrow: false,
      })
    }
    for (const row of node.rows) {
      if (row.facts.way.kind !== 'end') continue
      const id = `end ${node.key} ${row.facts.outcome}`
      ends.push({ id, step: node.key, x: endsAt, y: row.y, result: row.facts.way.result })
      edges.push({
        id,
        kind: 'end',
        path: lineOf([
          [right, row.y],
          [endsAt, row.y],
        ]),
        steps: [node.key],
        arrow: true,
      })
    }
  })

  // One track for each place that something leads to, so that lines with the
  // same destination become one line. The short runs stand nearest.
  const runs = new Map<string, Run>()
  // Two lines that enter one step do so side by side.
  const arrivals = new Map<string, number>()
  const enter = (node: NodePlace): number => {
    const count = arrivals.get(node.key) ?? 0
    arrivals.set(node.key, count + 1)
    return node.y + ENTRY + ([0, -11, 11][count] ?? 0)
  }
  for (const node of nodes) {
    for (const row of node.rows) {
      const { way } = row.facts
      const to = destinations(way, node, nodes)
      if (to === undefined) continue
      const id = `${to.kind} ${to.id}`
      const run = runs.get(id) ?? { id, kind: to.kind, from: [], to: [] }
      runs.set(id, run)
      run.from.push({ step: node.key, y: row.y })
      for (const place of to.nodes) {
        if (!run.to.some((entry) => entry.step === place.key))
          run.to.push({ step: place.key, y: enter(place) })
      }
    }
  }
  const spans = [...runs.values()].map((run) => {
    const ys = [...run.from, ...run.to].map((place) => place.y)
    return { run, top: Math.min(...ys), bottom: Math.max(...ys) }
  })
  spans.sort((a, b) => a.bottom - a.top - (b.bottom - b.top))
  const tracks: { top: number; bottom: number }[][] = []
  const trackX = (track: number): number =>
    (hasEnd ? endsAt + END_WIDTH : right) + 24 + track * TRACK
  for (const span of spans) {
    let track = tracks.findIndex((held) =>
      held.every((other) => span.top > other.bottom + 8 || span.bottom < other.top - 8)
    )
    if (track === -1) {
      track = tracks.length
      tracks.push([])
    }
    tracks[track]?.push({ top: span.top, bottom: span.bottom })
    const at = trackX(track)
    const { run } = span
    const order = (key: string): number => nodes.findIndex((node) => node.key === key)
    const leads = (from: string, to: string): boolean =>
      run.kind === 'back' ? order(to) < order(from) : order(to) > order(from)
    // The trunk in parts, so that only the part that an outcome runs along
    // stands out with its step.
    const reach = run.from.map((from) => {
      const ends = run.to
        .filter((to) => to.step !== from.step && leads(from.step, to.step))
        .map((to) => to.y)
      return {
        step: from.step,
        top: Math.min(from.y, ...ends),
        bottom: Math.max(from.y, ...ends),
      }
    })
    const cuts = [...new Set([...run.from, ...run.to].map((place) => place.y))].sort(
      (a, b) => a - b
    )
    cuts.slice(1).forEach((bottom, index) => {
      const top = cuts[index] ?? bottom
      edges.push({
        id: `${run.id} trunk ${index}`,
        kind: run.kind,
        path: `M${at} ${top}L${at} ${bottom}`,
        steps: reach
          .filter((entry) => entry.top <= top && entry.bottom >= bottom)
          .map((entry) => entry.step),
        arrow: false,
      })
    })
    for (const from of run.from) {
      edges.push({
        id: `${run.id} from ${from.step} ${from.y}`,
        kind: run.kind,
        path: `M${right} ${from.y}L${at} ${from.y}`,
        steps: [from.step],
        arrow: false,
      })
    }
    for (const to of run.to) {
      edges.push({
        id: `${run.id} to ${to.step}`,
        kind: run.kind,
        path: `M${at} ${to.y}L${right} ${to.y}`,
        steps: [
          to.step,
          ...run.from.map((from) => from.step).filter((step) => leads(step, to.step)),
        ],
        arrow: true,
      })
    }
  }
  const widest = tracks.length > 0 ? trackX(tracks.length - 1) : hasEnd ? endsAt + END_WIDTH : right
  return {
    width: widest + EDGE,
    height: (last === undefined ? y : finish.y + finish.height) + EDGE,
    center,
    start,
    finish,
    nodes,
    ends,
    edges,
    skipWidth,
  }
}

function destinations(
  way: Way,
  from: NodePlace,
  nodes: readonly NodePlace[]
):
  | { readonly id: string; readonly kind: 'forward' | 'back'; readonly nodes: readonly NodePlace[] }
  | undefined {
  if (way.kind === 'any-earlier') {
    return { id: 'earlier', kind: 'back', nodes: nodes.slice(0, from.index) }
  }
  if (way.kind !== 'back' && way.kind !== 'forward') return undefined
  const to = nodes.find((node) => node.key === way.to)
  return to === undefined ? undefined : { id: way.to, kind: way.kind, nodes: [to] }
}
