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

/** A name that settles when the person leaves it, while they type and while they do not. */
export interface Typed {
  readonly text: string
  /** The name in the draft that the text started from. */
  readonly name: string
  /** What is named; another thing has another text. */
  readonly id: string
  readonly typing: boolean
}

/** Take the name that the draft has now. What a person is typing stays, whoever changed the name. */
export function followName(held: Typed, name: string, id: string): Typed {
  if (held.name === name && held.id === id) return held
  if (held.typing && held.id === id) return { ...held, name }
  return { text: name, name, id, typing: false }
}

/** The text of a name, how to type in it, and what to do when it settles or goes back. */
export function useName(
  name: string,
  id: string
): {
  readonly text: string
  readonly type: (text: string) => void
  /** Without a text, the name as the draft has it. */
  readonly settle: (text?: string) => void
} {
  const [held, setHeld] = useState<Typed>({ text: name, name, id, typing: false })
  const now = followName(held, name, id)
  if (now !== held) setHeld(now)
  return {
    text: now.text,
    type: (text) => setHeld({ text, name, id, typing: true }),
    settle: (text = name) => setHeld({ text, name, id, typing: false }),
  }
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
