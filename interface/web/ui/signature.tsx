// A signature field (FM-8, ADR 0020): draw or type, and a signature with its
// check. The page sends the mark only; the engine decides who signed, when and
// what. A drawing is numbers in a box of 600 by 200, never markup.

import { Badge } from '@astryxdesign/core/Badge'
import { Button } from '@astryxdesign/core/Button'
import { FieldStatus } from '@astryxdesign/core/FieldStatus'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type PointerEvent, type ReactNode, useId, useRef, useState } from 'react'
import type { FormField, JsonValue } from '../../app/form.js'
import {
  checkWords,
  pathOf,
  type SignatureView as Signed,
  type Strokes,
  simplify,
  toBox,
} from '../../app/signature.js'
import { usePeople } from '../lib/session.js'
import { exactTime, humanize } from '../lib/words.js'
import css from './signature.module.css'

/** The limits of the contract (SignatureStrokes in openapi.yaml). */
const MAX_STROKES = 64
const MAX_POINTS = 1200

type Mark = { readonly typed?: string; readonly drawn?: Strokes }

export function SignatureField(props: {
  readonly field: FormField
  readonly value: JsonValue | undefined
  readonly onChange: (value: JsonValue | undefined) => void
  readonly error?: string | undefined
}): ReactNode {
  const { field, onChange } = props
  const mark = (props.value ?? {}) as Mark & Partial<Signed>
  const [mode, setMode] = useState<'type' | 'draw'>(mark.drawn === undefined ? 'type' : 'draw')
  const label = field.label ?? humanize(field.key)
  const id = useId()
  // What the read holds is a signature; what this session made is a mark.
  if (mark.signer !== undefined && (!field.editable || mark.state === 'valid')) {
    return (
      <div className={css.pad}>
        <span className={css.label}>{label}</span>
        <SignatureView value={props.value} />
        {field.editable ? (
          <span>
            <Button
              label="Sign again"
              size="sm"
              data-signature-again={field.key}
              onClick={() => onChange(undefined)}
            />
          </span>
        ) : null}
      </div>
    )
  }
  if (!field.editable) {
    return (
      <div className={css.pad}>
        <span className={css.label}>{label}</span>
        <span className={css.quiet}>Not signed</span>
      </div>
    )
  }
  const strokes = mark.drawn ?? []
  return (
    <fieldset
      className={css.pad}
      aria-label={label}
      aria-describedby={
        [
          field.statement === undefined ? '' : `${id}-statement`,
          props.error === undefined || mode === 'type' ? '' : `${id}-wrong`,
        ]
          .filter(Boolean)
          .join(' ') || undefined
      }
      data-signature-field={field.key}
    >
      <div className={css.head}>
        <span className={css.label}>
          {label}
          <span className={css.quiet}>{field.required ? ' · Required' : ' · Optional'}</span>
        </span>
        <SegmentedControl
          label="How to sign"
          size="sm"
          value={mode}
          onChange={(next: string) => {
            setMode(next === 'draw' ? 'draw' : 'type')
            onChange(undefined)
          }}
        >
          <SegmentedControlItem value="type" label="Type" />
          <SegmentedControlItem value="draw" label="Draw" />
        </SegmentedControl>
      </div>
      {field.statement === undefined ? null : (
        <p id={`${id}-statement`} className={css.statement}>
          {field.statement}
        </p>
      )}
      {mode === 'type' ? (
        <TextInput
          label="Your full name"
          isLabelHidden
          placeholder="Your full name"
          autoComplete="name"
          value={mark.typed ?? ''}
          {...(props.error === undefined
            ? {}
            : {
                status: { type: 'error' as const, message: props.error },
                'data-error-for': field.key,
              })}
          data-signature-name={field.key}
          onChange={(next) => onChange(next.trim() === '' ? undefined : { typed: next })}
        />
      ) : (
        <>
          <Surface
            strokes={strokes}
            onStroke={(stroke) =>
              onChange({ drawn: [...strokes, stroke] as unknown as JsonValue[] })
            }
          />
          <span className={css.tools}>
            <Button
              label="Undo last line"
              size="sm"
              variant="ghost"
              isDisabled={strokes.length === 0}
              onClick={() =>
                onChange(
                  strokes.length < 2
                    ? undefined
                    : { drawn: strokes.slice(0, -1) as unknown as JsonValue[] }
                )
              }
            />
            <Button
              label="Clear"
              size="sm"
              variant="ghost"
              isDisabled={strokes.length === 0}
              onClick={() => onChange(undefined)}
            />
          </span>
        </>
      )}
      {props.error === undefined ? (
        <p className={css.note}>
          Your name, the time and these answers are recorded with the signature.
        </p>
      ) : mode === 'type' ? null : (
        <FieldStatus
          id={`${id}-wrong`}
          type="error"
          variant="detached"
          message={props.error}
          data-error-for={field.key}
        />
      )}
    </fieldset>
  )
}

/** One finger, a pen or the mouse draws. The surface takes no touch gesture, so the page stays. */
function Surface(props: {
  readonly strokes: Strokes
  readonly onStroke: (stroke: readonly number[]) => void
}): ReactNode {
  const pointer = useRef<number | undefined>(undefined)
  const raw = useRef<number[]>([])
  const line = useRef<SVGPathElement>(null)
  const used = props.strokes.reduce((sum, stroke) => sum + stroke.length / 2, 0)
  const add = (event: PointerEvent<SVGSVGElement>): void => {
    const [x, y] = toBox(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
    raw.current.push(x, y)
    line.current?.setAttribute('d', pathOf(raw.current))
  }
  const end = (event: PointerEvent<SVGSVGElement>): void => {
    if (event.pointerId !== pointer.current) return
    pointer.current = undefined
    line.current?.setAttribute('d', '')
    const stroke = simplify(raw.current).slice(0, (MAX_POINTS - used) * 2)
    if (stroke.length >= 4) props.onStroke(stroke)
  }
  return (
    <svg
      viewBox="0 0 600 200"
      className={css.surface}
      role="img"
      aria-label="Draw your signature here, or choose Type"
      onPointerDown={(event) => {
        if (pointer.current !== undefined || event.button !== 0) return
        if (props.strokes.length >= MAX_STROKES || used >= MAX_POINTS - 2) return
        event.preventDefault()
        pointer.current = event.pointerId
        event.currentTarget.setPointerCapture(event.pointerId)
        raw.current = []
        add(event)
      }}
      onPointerMove={(event) => event.pointerId === pointer.current && add(event)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <Drawing strokes={props.strokes} />
      <path ref={line} />
    </svg>
  )
}

const Drawing = ({ strokes }: { readonly strokes: Strokes }): ReactNode =>
  strokes.map((stroke, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a stroke has no identity but its place
    <path key={index} d={pathOf(stroke)} />
  ))

/** One signature to read: the mark, who, when, what it means and what the check says. */
export function SignatureView(props: {
  readonly value: JsonValue | undefined
  readonly names?: Readonly<Record<string, string>> | undefined
}): ReactNode {
  const { nameOf } = usePeople()
  const view = props.value as unknown as Partial<Signed> | undefined
  if (view?.signer === undefined || view.at === undefined) {
    return <span className={css.quiet}>Not signed</span>
  }
  const signer = nameOf(view.signer, props.names)
  const valid = view.state === 'valid'
  return (
    <figure className={css.signed} data-signature={view.field} data-signature-state={view.state}>
      {view.strokes === undefined ? (
        <p className={css.typed}>{view.name}</p>
      ) : (
        <svg viewBox="0 0 600 200" role="img" aria-label={`The signature that ${signer} drew`}>
          <Drawing strokes={view.strokes} />
        </svg>
      )}
      <figcaption>
        {view.statement === undefined ? null : <span>{view.statement}</span>}
        <span className={css.quiet}>{`${signer}, ${exactTime(view.at)}`}</span>
        <span>
          <Badge
            variant={valid ? 'success' : 'error'}
            label={valid ? 'Verified' : 'Changed after signing'}
          />
        </span>
        {valid ? null : <span className={css.quiet}>{checkWords(view as Signed)}</span>}
      </figcaption>
    </figure>
  )
}
