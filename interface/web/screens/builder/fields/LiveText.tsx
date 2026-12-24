// A text of the draft that a person types in. The draft trims what it keeps, so
// the words on the screen are their own until the draft says something else.

import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useEffect, useRef, useState } from 'react'

/** The text on the screen, and how to change it. */
export function useLiveText(
  value: string,
  commit: (text: string) => void
): readonly [string, (text: string) => void] {
  const [text, setText] = useState(value)
  const sent = useRef(value)
  useEffect(() => {
    // An answer of the draft that is not what was typed here: undo, or another person.
    if (value.trim() !== sent.current.trim()) {
      sent.current = value
      setText(value)
    }
  }, [value])
  return [
    text,
    (next) => {
      sent.current = next
      setText(next)
      commit(next)
    },
  ]
}

export function LiveText(props: {
  readonly label: string
  readonly value: string
  readonly onChange: (text: string) => void
  readonly onDone?: () => void
  readonly rows?: number
  readonly description?: string
  readonly placeholder?: string
  readonly isDisabled?: boolean
  readonly isLabelHidden?: boolean
  /** The place that the others see while the focus is here. */
  readonly onFocus?: () => void
  readonly name?: string
  readonly maxLength?: number
}): ReactNode {
  const [text, change] = useLiveText(props.value, props.onChange)
  const shared = {
    label: props.label,
    value: text,
    onChange: (next: string) =>
      change(props.maxLength === undefined ? next : next.slice(0, props.maxLength)),
    onBlur: () => props.onDone?.(),
    onFocus: () => props.onFocus?.(),
    isDisabled: props.isDisabled === true,
    isLabelHidden: props.isLabelHidden === true,
    width: '100%',
    ...(props.name === undefined ? {} : { 'data-input': props.name }),
    ...(props.description === undefined ? {} : { description: props.description }),
    ...(props.placeholder === undefined ? {} : { placeholder: props.placeholder }),
  }
  return props.rows === undefined ? (
    <TextInput {...shared} autoComplete="off" />
  ) : (
    <TextArea {...shared} rows={props.rows} />
  )
}
